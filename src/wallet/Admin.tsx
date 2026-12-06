import { useCallback, useState, type FormEvent } from "react";
import { useOutletContext } from "react-router-dom";
import { formatAmount, parseAmount, PAGE_SIZE, uuid } from "./domain";
import { callRpc, localTime, Refusal } from "./requestsApi";
import { Pagination } from "./Pagination";
import { useLiveRead } from "./useLiveRead";
import type { Account } from "./Views";

type WalletRow = {
  user_id: string;
  display_name: string;
  status: string;
  balance_minor: number;
};
type Action = "credit" | "block" | "unblock";
type Audit = {
  operation_id: string;
  actor_id: string;
  target_id: string;
  action: Action;
  amount_minor: number;
  occurred_at: string;
};
type Order = Pick<
  Audit,
  "operation_id" | "target_id" | "action" | "amount_minor"
> & { name: string };
const labels = {
  block: "Blokada",
  unblock: "Odblokowanie",
  credit: "Zasilenie testowe",
};
function restore(key: string): Order | null {
  try {
    const row = JSON.parse(sessionStorage.getItem(key) ?? "null");
    return row &&
      uuid.test(row.operation_id) &&
      uuid.test(row.target_id) &&
      Object.hasOwn(labels, row.action) &&
      Number.isSafeInteger(row.amount_minor) &&
      typeof row.name === "string"
      ? row
      : null;
  } catch {
    return null;
  }
}

export default function AdminPage() {
  const { id } = useOutletContext<Account>();
  const storage = "web-admin-pending:" + id;
  const [accountsOffset, setAccountsOffset] = useState(0);
  const [eventsOffset, setEventsOffset] = useState(0);
  const readAccounts = useCallback(
    () =>
      callRpc<WalletRow[]>("web_admin_accounts", { p_offset: accountsOffset }),
    [accountsOffset],
  );
  const readEvents = useCallback(
    () => callRpc<Audit[]>("web_admin_events", { p_offset: eventsOffset }),
    [eventsOffset],
  );
  const accounts = useLiveRead(readAccounts);
  const events = useLiveRead(readEvents);
  const [target, setTarget] = useState<WalletRow>();
  const [order, setOrder] = useState<Order | null>(() => restore(storage));
  const [submitted, setSubmitted] = useState(Boolean(order));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  function prepare(wallet: WalletRow, action: Action, amount = 0) {
    setError("");
    setNotice("");
    setOrder({
      operation_id: crypto.randomUUID(),
      target_id: wallet.user_id,
      name: wallet.display_name,
      action,
      amount_minor: amount,
    });
  }
  function credit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const amount = parseAmount(
      String(new FormData(e.currentTarget).get("amount")),
    );
    if (!amount || !target) {
      setError("Podaj dodatnią kwotę z dokładnością do grosza.");
      return;
    }
    prepare(target, "credit", amount);
  }
  async function confirm() {
    if (!order || busy) return;
    try {
      sessionStorage.setItem(storage, JSON.stringify(order));
    } catch {
      setError("Włącz pamięć sesji przeglądarki, aby zatwierdzić operację.");
      return;
    }
    setBusy(true);
    setError("");
    setSubmitted(true);
    try {
      await callRpc("web_admin_apply", {
        p_operation: order.operation_id,
        p_target: order.target_id,
        p_action: order.action,
        p_amount_minor: order.amount_minor,
      });
      setNotice("Zapisano operację " + order.operation_id + ".");
      setOrder(null);
      setSubmitted(false);
      setTarget(undefined);
      sessionStorage.removeItem(storage);
      setEventsOffset(0);
      accounts.retry();
      events.retry();
    } catch (e) {
      setError((e as Error).message);
      if (e instanceof Refusal) {
        setSubmitted(false);
        sessionStorage.removeItem(storage);
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <h1>Administracja</h1>
      <section className="panel">
        <h2>Portfele użytkowników</h2>
        {accounts.error && (
          <p role="alert">
            {accounts.error}{" "}
            <button onClick={accounts.retry}>Ponów odczyt</button>
          </p>
        )}
        {!accounts.data && !accounts.error && (
          <p role="status">Pobieranie portfeli…</p>
        )}
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Użytkownik</th>
                <th>Status</th>
                <th>Saldo</th>
                <th>Operacja</th>
              </tr>
            </thead>
            <tbody>
              {accounts.data?.slice(0, PAGE_SIZE).map((w) => (
                <tr key={w.user_id}>
                  <td>
                    {w.display_name}
                    <small>{w.user_id}</small>
                  </td>
                  <td>{w.status === "active" ? "Aktywny" : "Zablokowany"}</td>
                  <td className="amount">{formatAmount(w.balance_minor)}</td>
                  <td>
                    <div className="row-actions">
                      <button
                        disabled={!!order}
                        className="secondary"
                        onClick={() =>
                          prepare(
                            w,
                            w.status === "active" ? "block" : "unblock",
                          )
                        }
                      >
                        {w.status === "active" ? "Zablokuj" : "Odblokuj"}
                      </button>
                      {w.status === "active" && (
                        <button
                          className="secondary"
                          disabled={!!order}
                          onClick={() => {
                            setTarget(w);
                            setError("");
                            setNotice("");
                          }}
                        >
                          Zasil testowo
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pagination
          offset={accountsOffset}
          setOffset={setAccountsOffset}
          more={(accounts.data?.length ?? 0) > PAGE_SIZE}
        />
      </section>
      {target && !order && (
        <section className="panel form-panel">
          <h2>Zasilenie testowe</h2>
          <p>
            {target.display_name} · {target.user_id}
          </p>
          <form onSubmit={credit}>
            <label>
              Kwota (PLN)
              <input
                key={target.user_id}
                name="amount"
                inputMode="decimal"
                required
              />
            </label>
            <button>Sprawdź dane zasilenia</button>
          </form>
        </section>
      )}
      {order && (
        <section className="panel form-panel">
          <h2>Potwierdź operację</h2>
          <dl>
            <dt>Operacja</dt>
            <dd>{labels[order.action]}</dd>
            <dt>Użytkownik</dt>
            <dd>
              {order.name} · {order.target_id}
            </dd>
            {order.action === "credit" && (
              <>
                <dt>Kwota</dt>
                <dd>{formatAmount(order.amount_minor)}</dd>
              </>
            )}
          </dl>
          <div className="actions">
            <button disabled={busy} onClick={confirm}>
              {busy
                ? "Zapisywanie…"
                : submitted
                  ? "Ponów tę samą operację"
                  : "Zatwierdź operację"}
            </button>
            {!submitted && (
              <button className="secondary" onClick={() => setOrder(null)}>
                Wróć
              </button>
            )}
          </div>
        </section>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <section className="panel">
        <h2>Dziennik audytowy</h2>
        {events.error && (
          <p role="alert">
            {events.error} <button onClick={events.retry}>Ponów odczyt</button>
          </p>
        )}
        {!events.data && !events.error && (
          <p role="status">Pobieranie zdarzeń…</p>
        )}
        {events.data?.length === 0 && <p>Brak zdarzeń na tej stronie.</p>}
        {!!events.data?.length && (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Czas i ID operacji</th>
                  <th>Operacja</th>
                  <th>Administrator</th>
                  <th>Konto docelowe</th>
                </tr>
              </thead>
              <tbody>
                {events.data.slice(0, PAGE_SIZE).map((ev) => (
                  <tr key={ev.operation_id}>
                    <td>
                      {localTime(ev.occurred_at)}
                      <small>{ev.operation_id}</small>
                    </td>
                    <td>
                      {labels[ev.action]}
                      {ev.action === "credit" && (
                        <small>{formatAmount(ev.amount_minor)}</small>
                      )}
                    </td>
                    <td>{ev.actor_id}</td>
                    <td>{ev.target_id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination
          offset={eventsOffset}
          setOffset={setEventsOffset}
          more={(events.data?.length ?? 0) > PAGE_SIZE}
        />
      </section>
    </>
  );
}
