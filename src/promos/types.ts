import type { ChainId } from "../types.js";

/** Ficha estándar de una promo bancaria o de medio de pago. */
export interface BankPromo {
  chainId: ChainId;
  sourceUrl: string;
  rawText: string;
  title: string | null;
  kind: "discount" | "installments";
  audience: "general" | "special"; // special = jubilados, ANSES, empleados públicos, clubes (fuera del MVP)
  issuers: string[];
  networks: string[];
  cardTypes: string[];
  weekdays: number[]; // 0 = domingo; vacío = todos los días
  channel: "online" | "store" | "any";
  discountPct: number | null;
  capAmount: number | null;
  capPeriod: "purchase" | "day" | "week" | "month" | null;
  minPurchase: number | null;
  stackable: boolean | null;
  validFrom: string | null;
  validTo: string | null;
  extractedBy: string;
}
