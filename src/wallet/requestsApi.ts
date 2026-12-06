import { supabase } from "../client";
import { rejection } from "./domain";

export type RequestState = "pending" | "paid" | "expired" | "cancelled";
export type RequestDetails = {
  id: string;
  recipient_user_id: string;
  display_name: string;
  amount_minor: number;
  title: string;
  expires_at: string;
  status: RequestState;
};
export const stateLabel: Record<RequestState, string> = {
  pending: "Oczekuje na płatność",
  paid: "Opłacona",
  expired: "Wygasła",
  cancelled: "Anulowana",
};
const messages: Record<string, string> = {
  REQUEST_UNAVAILABLE: "Prośba nie jest już dostępna do realizacji.",
  REQUEST_CHANGED:
    "Dane prośby uległy zmianie. Sprawdź zaktualizowaną kwotę, tytuł i odbiorcę.",
  INVALID_REQUEST: "Sprawdź kwotę i tytuł prośby.",
  ADMIN_REQUIRED: "Ta operacja wymaga roli administratora.",
  INVALID_OPERATION: "Sprawdź dane operacji.",
  WALLET_MISSING: "Nie znaleziono portfela.",
  KEY_CONFLICT: "Identyfikator został już użyty dla innych danych.",
};
export class Refusal extends Error {}

export async function callRpc<T>(
  name: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await supabase!.rpc(name, args);
  if (error) {
    if (error.code === "PT429" || error.message === "RATE_LIMIT") throw new Refusal(rejection("RATE_LIMIT"));
    if (error.code === "42501")
      throw new Refusal(
        "Brak uprawnień do tej operacji lub portfel jest zablokowany.",
      );
    if (error.code === "P0001")
      throw new Refusal(messages[error.message] ?? rejection(error.message));
    throw new Error(
      "Nie udało się potwierdzić wyniku. Sprawdź połączenie i ponów tę samą operację.",
    );
  }
  if (data?.error)
    throw new Refusal(messages[data.error] ?? rejection(data.error));
  return data as T;
}

export type OwnRequest = Pick<
  RequestDetails,
  "id" | "title" | "amount_minor" | "expires_at"
> & {
  paid_transaction_id: string | null;
  cancelled_at: string | null;
};
export async function listRequests(user: string, offset: number) {
  const { data, error } = await supabase!
    .from("payment_requests")
    .select("id,title,amount_minor,expires_at,paid_transaction_id,cancelled_at")
    .eq("recipient_user_id", user)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .range(offset, offset + 25);
  if (error) throw error;
  return data as OwnRequest[];
}
export function localTime(value: string) {
  return new Date(value).toLocaleString("pl-PL");
}
