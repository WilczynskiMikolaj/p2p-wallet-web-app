import { Pagination } from "./Pagination";
import { useCallback, useRef, useState, type FormEvent } from "react";
import {
  Link,
  useNavigate,
  useOutletContext,
  useParams,
} from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { formatAmount, paymentRequestFields, PAGE_SIZE, uuid } from "./domain";
import {
  callRpc,
  listRequests,
  localTime,
  stateLabel,
  type RequestDetails,
} from "./requestsApi";
import { useLiveRead } from "./useLiveRead";
import type { Account } from "./Views";

export function RequestsPage() {
  const { id } = useOutletContext<Account>();
  const navigate = useNavigate();
  const [offset, setOffset] = useState(0);
  const read = useCallback(() => listRequests(id, offset), [id, offset]);
  const list = useLiveRead(read);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<{ id: string; title: string; amount: number } | null>(
    null,
  );
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    setError("");
    setBusy(true);
    try {
      const { amount, title } = paymentRequestFields(String(values.get("amount")), String(values.get("title")));
      if (pending.current?.title !== title || pending.current.amount !== amount)
        pending.current = { id: crypto.randomUUID(), title, amount };
      const requestId = await callRpc<string>("web_create_request", {
        p_id: pending.current.id,
        p_amount_minor: amount,
        p_title: title,
      });
      navigate("/pay/" + requestId);
    } catch (e) {
      setError((e as Error).message);
      list.retry();
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <h1>Prośby o płatność</h1>
      <div className="grid requests-grid">
        <section className="panel">
          <h2>Nowa prośba</h2>
          <form onSubmit={create}>
            <label>
              Kwota (PLN)
              <input
                name="amount"
                inputMode="decimal"
                placeholder="0,00"
                required
              />
            </label>
            <label>
              Tytuł prośby
              <input name="title" required />
            </label>
            <p>Link i kod QR będą ważne przez 15 minut.</p>
            <button disabled={busy}>
              {busy ? "Tworzenie…" : "Utwórz prośbę"}
            </button>
          </form>
          {error && <p role="alert">{error}</p>}
        </section>
        <section className="panel">
          <h2>Twoje prośby</h2>
          {list.error && (
            <p role="alert">
              {list.error} <button onClick={list.retry}>Ponów odczyt</button>
            </p>
          )}
          {!list.data && !list.error && <p role="status">Pobieranie próśb…</p>}
          {list.data?.length === 0 && <p>Brak próśb na tej stronie.</p>}
          <ul className="request-list">
            {list.data?.slice(0, PAGE_SIZE).map((r) => (
              <li key={r.id}>
                <Link to={"/pay/" + r.id}>
                  {r.title} · {formatAmount(r.amount_minor)}
                </Link>
                <small>
                  {
                    stateLabel[
                      r.paid_transaction_id
                        ? "paid"
                        : r.cancelled_at
                          ? "cancelled"
                          : Date.parse(r.expires_at) <= Date.now()
                            ? "expired"
                            : "pending"
                    ]
                  }
                </small>
              </li>
            ))}
          </ul>
          <Pagination
            offset={offset}
            setOffset={setOffset}
            more={(list.data?.length ?? 0) > PAGE_SIZE}
          />
        </section>
      </div>
    </>
  );
}

export function PayPage() {
  const { id } = useParams();
  if (!id || !uuid.test(id))
    return (
      <>
        <h1>Nieprawidłowy link</h1>
        <Link to="/app">Wróć do portfela</Link>
      </>
    );
  return <Payment key={id} requestId={id} />;
}

function Payment({ requestId }: { requestId: string }) {
  const { id: actor } = useOutletContext<Account>();
  const read = useCallback(
    () =>
      callRpc<RequestDetails | null>("web_request_details", {
        p_id: requestId,
      }),
    [requestId],
  );
  const { data, error, retry } = useLiveRead(read);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [outcome, setOutcome] = useState<"paid" | "cancelled">();
  const owner = data?.recipient_user_id === actor;
  const url = new URL("/pay/" + requestId, window.location.origin).href;
  const status = outcome ?? data?.status;
  async function act() {
    if (busy || status !== "pending" || !data) return;
    setBusy(true);
    setFailure("");
    setNotice("");
    try {
      if (owner) await callRpc("web_cancel_request", { p_id: requestId });
      else
        await callRpc("web_pay_request", {
          p_id: requestId,
          p_expected_recipient: data.recipient_user_id,
          p_expected_amount: data.amount_minor,
          p_expected_title: data.title,
        });
      setOutcome(owner ? "cancelled" : "paid");
      setNotice(owner ? "Prośba została anulowana." : "Płatność zaksięgowana.");
    } catch (e) {
      setFailure((e as Error).message);
    } finally {
      retry();
      setBusy(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setNotice("Skopiowano link.");
    } catch {
      setNotice("Zaznacz link poniżej i skopiuj go ręcznie.");
    }
  }
  return (
    <>
      <h1>Prośba o płatność</h1>
      {error && (
        <p role="alert">
          {error} <button onClick={retry}>Ponów odczyt</button>
        </p>
      )}
      {data === undefined && !error && <p role="status">Pobieranie prośby…</p>}
      {data === null && <p>Nie znaleziono prośby pod tym adresem.</p>}
      {data && status && (
        <div className="grid">
          <section className="panel">
            <h2>{data.title}</h2>
            <strong className="review-amount">
              {formatAmount(data.amount_minor)}
            </strong>
            <dl>
              <dt>Odbiorca</dt>
              <dd>{data.display_name}</dd>
              <dd>{data.recipient_user_id}</dd>
              <dt>Status</dt>
              <dd>{stateLabel[status]}</dd>
              <dt>Termin ważności</dt>
              <dd>{localTime(data.expires_at)}</dd>
            </dl>
            {status === "pending" && (
              <button
                className={owner ? "secondary" : ""}
                onClick={act}
                disabled={busy || !!error}
              >
                {busy
                  ? "Przetwarzanie…"
                  : owner
                    ? "Anuluj prośbę"
                    : "Potwierdź i zapłać " + formatAmount(data.amount_minor)}
              </button>
            )}
          </section>
          {owner && status === "pending" && (
            <section className="panel qr-panel">
              <h2>Udostępnij prośbę</h2>
              <QRCodeSVG
                value={url}
                size={208}
                level="M"
                marginSize={4}
                title="Kod QR z linkiem do płatności"
                role="img"
              />
              <label>
                Link do płatności
                <input
                  readOnly
                  value={url}
                  onFocus={(e) => e.target.select()}
                />
              </label>
              <button className="secondary" onClick={copy}>
                Kopiuj link
              </button>
            </section>
          )}
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {failure && (
        <p className="error" role="alert">
          {failure}
        </p>
      )}
      <Link to={owner ? "/app/requests" : "/app/history"}>
        {owner ? "Twoje prośby" : "Historia transakcji"} →
      </Link>
    </>
  );
}
