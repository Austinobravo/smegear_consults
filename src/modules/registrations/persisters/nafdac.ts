import "server-only";

import type { NafdacData } from "../schemas/nafdac";
import type { PersistContext } from "./context";

const asDate = (iso: string) => new Date(`${iso}T00:00:00Z`);

export async function persistNafdac(ctx: PersistContext, data: NafdacData) {
  ctx.attachFiles([], data);
  for (const [position, product] of data.products.entries()) {
    const factoryAddressId = await ctx.address("FACTORY", product.factoryAddress);
    const row = await ctx.tx.product.create({
      data: {
        applicationId: ctx.applicationId,
        position,
        name: product.name,
        manufacturerName: product.manufacturerName,
        factoryAddressId,
        netContent: product.netContent,
        batchNumber: product.batchNumber,
        directionsForUse: product.directionsForUse,
        manufacturingDate: asDate(product.manufacturingDate),
        bestBeforeDate: asDate(product.bestBeforeDate),
        nafdacNumber: product.firstTimeRegistration === "no" ? product.nafdacNumber : null,
        storageConditions: product.storageConditions,
        wasteDisposalInfo: product.wasteDisposalInfo,
        ingredients: {
          create: product.ingredients.map((ingredient, index) => ({
            position: index + 1,
            name: ingredient.name,
            proportion: ingredient.proportion,
          })),
        },
      },
      select: { id: true },
    });
    await ctx.responses({ [`products.${position}.firstTimeRegistration`]: product.firstTimeRegistration });
    ctx.attachFiles(["products"], product, { productId: row.id });
  }
}
