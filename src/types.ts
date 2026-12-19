export type ChainId = "disco" | "jumbo" | "carrefour" | "dia" | "coto";

/** Un producto tal como lo publica una cadena en un momento dado. */
export interface ListingSnapshot {
  chainId: ChainId;
  chainSku: string;
  name: string;
  brand: string | null;
  ean: string | null;
  url: string | null;
  imageUrl: string | null;
  chainCategory: string | null;
  price: number;
  listPrice: number | null;
  promoText: string | null;
}
