import "dotenv/config";
import bcrypt from "bcryptjs";
import { prisma } from "../src/config/database";
import { env } from "../src/config/env";

const categories = [
  { name: "Fresh food", slug: "fresh-food", description: "Fresh produce and everyday essentials", displayOrder: 1 },
  { name: "Dairy", slug: "dairy", description: "Milk, cheese, eggs, and dairy products", displayOrder: 2 },
  { name: "Bakery", slug: "bakery", description: "Fresh breads and bakery items", displayOrder: 3 },
  { name: "Household", slug: "household", description: "Home and cleaning essentials", displayOrder: 4 },
  { name: "Beverages", slug: "beverages", description: "Drinks for every day", displayOrder: 5 },
];

const products = [
  ["Himalayan Apples", "himalayan-apples", "fresh-food", 18000, 21000, "1 kg"],
  ["Green Apples", "green-apples", "fresh-food", 22000, null, "1 kg"],
  ["Bananas", "bananas", "fresh-food", 6000, null, "6 pcs"],
  ["Oranges", "oranges", "fresh-food", 9000, 11000, "1 kg"],
  ["Potatoes", "potatoes", "fresh-food", 4000, null, "1 kg"],
  ["Tomatoes", "tomatoes", "fresh-food", 5500, null, "1 kg"],
  ["Fresh Spinach", "fresh-spinach", "fresh-food", 3500, null, "1 bunch"],
  ["Carrots", "carrots", "fresh-food", 5000, null, "500 g"],
  ["Farm Fresh Eggs", "farm-fresh-eggs", "dairy", 9600, null, "Pack of 6"],
  ["Whole Milk", "whole-milk", "dairy", 6800, null, "1 L"],
  ["Paneer", "paneer", "dairy", 12500, 14000, "200 g"],
  ["Butter", "butter", "dairy", 6200, null, "100 g"],
  ["Cheddar Cheese", "cheddar-cheese", "dairy", 14500, null, "200 g"],
  ["Plain Yogurt", "plain-yogurt", "dairy", 5500, null, "400 g"],
  ["Whole Wheat Bread", "whole-wheat-bread", "bakery", 5800, null, "400 g"],
  ["Multigrain Bread", "multigrain-bread", "bakery", 7200, null, "400 g"],
  ["Butter Croissants", "butter-croissants", "bakery", 8500, null, "Pack of 2"],
  ["Chocolate Muffins", "chocolate-muffins", "bakery", 9000, 10500, "Pack of 2"],
  ["Burger Buns", "burger-buns", "bakery", 4500, null, "Pack of 4"],
  ["Dishwashing Liquid", "dishwashing-liquid", "household", 11500, null, "500 ml"],
  ["Laundry Detergent", "laundry-detergent", "household", 24500, 28000, "1 kg"],
  ["Multipurpose Cleaner", "multipurpose-cleaner", "household", 13500, null, "500 ml"],
  ["Paper Towels", "paper-towels", "household", 16000, null, "Pack of 2"],
  ["Garbage Bags", "garbage-bags", "household", 8500, null, "Pack of 30"],
  ["Bottled Water", "bottled-water", "beverages", 2500, null, "1 L"],
  ["Apple Juice", "apple-juice", "beverages", 9500, null, "1 L"],
  ["Orange Juice", "orange-juice", "beverages", 9900, 11500, "1 L"],
  ["Green Tea", "green-tea", "beverages", 14500, null, "Pack of 25"],
  ["Ground Coffee", "ground-coffee", "beverages", 22000, null, "250 g"],
  ["Lemon Soda", "lemon-soda", "beverages", 4500, null, "750 ml"],
  ["Red Lentils", "red-lentils", "fresh-food", 9800, null, "1 kg"],
  ["Basmati Rice", "basmati-rice", "fresh-food", 18500, 21000, "1 kg"],
] as const;

async function seedCatalog() {
  const categoryBySlug = new Map<string, string>();
  for (const category of categories) {
    const saved = await prisma.category.upsert({
      where: { slug: category.slug },
      create: category,
      update: category,
    });
    categoryBySlug.set(saved.slug, saved.id);
  }

  for (const [name, slug, categorySlug, pricePaise, originalPricePaise, unit] of products) {
    const categoryId = categoryBySlug.get(categorySlug);
    if (!categoryId) throw new Error(`Missing seeded category '${categorySlug}'`);
    const product = await prisma.product.upsert({
      where: { slug },
      create: {
        name, slug, categoryId, pricePaise, originalPricePaise,
        description: `${name}, selected for Super Delivery customers in Leh.`,
        unit, isAvailable: true, isFeatured: ["himalayan-apples", "farm-fresh-eggs", "whole-wheat-bread"].includes(slug),
        imageUrl: null,
      },
      update: {
        name, categoryId, pricePaise, originalPricePaise,
        description: `${name}, selected for Super Delivery customers in Leh.`,
        unit, isAvailable: true,
      },
    });
    await prisma.inventory.upsert({
      where: { productId: product.id },
      create: { productId: product.id, quantity: 30, reservedQuantity: 0, lowStockThreshold: 5 },
      update: {},
    });
  }
}

async function seedDemoUsers() {
  if (env.NODE_ENV === "production" || !env.DEMO_MODE) return;
  const passwordHash = await bcrypt.hash("SuperDelivery123!", 12);
  const accounts = [
    { name: "Demo Customer", email: "customer@superdelivery.demo", phone: "+919400000001", role: "CUSTOMER" as const },
    { name: "Demo Admin", email: "admin@superdelivery.demo", phone: "+919400000002", role: "ADMIN" as const },
    ...Array.from({ length: 5 }, (_, index) => ({
      name: `Demo Rider ${index + 1}`,
      email: index === 0 ? "rider@superdelivery.demo" : `rider${index + 1}@superdelivery.demo`,
      phone: `+91940000000${index + 3}`,
      role: "RIDER" as const,
    })),
  ];

  for (const account of accounts) {
    const user = await prisma.user.upsert({
      where: { email: account.email },
      create: { ...account, passwordHash, isVerified: true },
      update: { ...account, passwordHash, isActive: true, isVerified: true },
    });
    if (account.role === "CUSTOMER") {
      await prisma.cart.upsert({ where: { userId: user.id }, create: { userId: user.id }, update: {} });
      if (!(await prisma.address.findFirst({ where: { userId: user.id } }))) {
        await prisma.address.create({
          data: {
            userId: user.id, label: "Home", fullAddress: "Main Market Road, Leh",
            city: "Leh", state: "Ladakh", postalCode: "194101",
            latitude: 34.1526, longitude: 77.5771, isDefault: true,
          },
        });
      }
    }
    if (account.role === "RIDER") {
      await prisma.riderProfile.upsert({
        where: { userId: user.id },
        create: { userId: user.id, vehicleType: "Motorcycle", vehicleNumber: `LA-${1000 + accounts.indexOf(account)}`, isApproved: true },
        update: { isApproved: true },
      });
    }
  }
}

async function main() {
  await seedCatalog();
  await seedDemoUsers();
  console.info(`Seeded ${products.length} products and ${categories.length} categories.`);
}

main()
  .catch((error: unknown) => {
    console.error("Database seed failed", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
