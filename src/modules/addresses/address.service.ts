import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database";
import { AppError } from "../../common/errors/AppError";
import type { addressPatchSchema, addressSchema } from "./address.validation";
import type { z } from "zod";

type AddressCreate = z.infer<typeof addressSchema>;
type AddressUpdate = z.infer<typeof addressPatchSchema>;

export async function listAddresses(userId: string) {
  return prisma.address.findMany({
    where: { userId, isDeleted: false },
    orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
  });
}

export async function createAddress(userId: string, input: AddressCreate) {
  return prisma.$transaction(async (tx) => {
    const existingDefault = await tx.address.findFirst({
      where: { userId, isDefault: true, isDeleted: false },
      select: { id: true },
    });
    const isDefault = input.isDefault ?? !existingDefault;
    if (isDefault) {
      await tx.address.updateMany({ where: { userId }, data: { isDefault: false } });
    }
    const data: Prisma.AddressUncheckedCreateInput = {
      userId,
      label: input.label,
      fullAddress: input.fullAddress,
      city: input.city,
      state: input.state,
      postalCode: input.postalCode,
      isDefault,
      landmark: input.landmark ?? null,
      latitude: input.latitude ?? null,
      longitude: input.longitude ?? null,
      deliveryInstructions: input.deliveryInstructions ?? null,
    };
    return tx.address.create({ data });
  }, { isolationLevel: "Serializable" });
}

export async function getAddress(userId: string, addressId: string) {
  const address = await prisma.address.findFirst({
    where: { id: addressId, userId, isDeleted: false },
  });
  if (!address) throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found");
  return address;
}

export async function updateAddress(userId: string, addressId: string, input: AddressUpdate) {
  return prisma.$transaction(async (tx) => {
    const address = await tx.address.findFirst({
      where: { id: addressId, userId, isDeleted: false },
      select: { id: true },
    });
    if (!address) throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found");
    if (input.isDefault === true) {
      await tx.address.updateMany({ where: { userId }, data: { isDefault: false } });
    }
    const data: Prisma.AddressUpdateInput = {};
    if (input.label !== undefined) data.label = input.label;
    if (input.fullAddress !== undefined) data.fullAddress = input.fullAddress;
    if (input.landmark !== undefined) data.landmark = input.landmark;
    if (input.city !== undefined) data.city = input.city;
    if (input.state !== undefined) data.state = input.state;
    if (input.postalCode !== undefined) data.postalCode = input.postalCode;
    if (input.latitude !== undefined) data.latitude = input.latitude;
    if (input.longitude !== undefined) data.longitude = input.longitude;
    if (input.deliveryInstructions !== undefined) data.deliveryInstructions = input.deliveryInstructions;
    if (input.isDefault !== undefined) data.isDefault = input.isDefault;
    return tx.address.update({ where: { id: address.id }, data });
  }, { isolationLevel: "Serializable" });
}

export async function deleteAddress(userId: string, addressId: string) {
  const address = await prisma.address.findFirst({
    where: { id: addressId, userId, isDeleted: false },
    select: { id: true },
  });
  if (!address) throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found");
  await prisma.address.update({ where: { id: address.id }, data: { isDeleted: true, isDefault: false } });
}

export async function setDefaultAddress(userId: string, addressId: string) {
  return prisma.$transaction(async (tx) => {
    const address = await tx.address.findFirst({
      where: { id: addressId, userId, isDeleted: false },
      select: { id: true },
    });
    if (!address) throw new AppError(404, "ADDRESS_NOT_FOUND", "Address not found");
    await tx.address.updateMany({ where: { userId }, data: { isDefault: false } });
    return tx.address.update({ where: { id: address.id }, data: { isDefault: true } });
  }, { isolationLevel: "Serializable" });
}
