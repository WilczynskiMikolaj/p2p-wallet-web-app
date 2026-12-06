import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { parseStageConfig, stageStorage } from "./staging";

export function StageSetup() {
  const [error, setError] = useState("");
  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    try {
      const config = parseStageConfig(
        String(fields.get("url")),
        String(fields.get("key")),
      );
      sessionStorage.setItem(stageStorage, JSON.stringify(config));
      window.location.replace("/login");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <main className="auth">
      <Link to="/">P2P Wallet</Link>
      <h1>Testowy Supabase</h1>
      <p>
        Wskaż osobny projekt z migracjami portfela. Ta konfiguracja działa w
        bieżącej karcie.
      </p>
      <form onSubmit={connect}>
        <label>
          URL projektu testowego
          <input name="url" type="url" required autoComplete="off" />
        </label>
        <label>
          Klucz publiczny
          <input name="key" required autoComplete="off" spellCheck={false} />
        </label>
        <button>Połącz i przejdź do logowania</button>
      </form>
      {error && <p role="alert">{error}</p>}
      <p>
        <Link to="/demo">Obejrzyj demonstrację bez logowania</Link>
      </p>
    </main>
  );
}

export function Demo() {
  return (
    <main className="content">
      <p>
        <Link to="/">P2P Wallet</Link>
      </p>
      <h1>Płatność z kodu QR</h1>
      <video
        controls
        preload="metadata"
        className="demo-film"
        aria-label="Demonstracja płatności na dwóch kontach testowych"
        src="/demo-etap4.mp4"
      />
      <p>
        Anna wystawia prośbę o 12,30 zł. Jan otwiera link i zatwierdza płatność.
        Kolejne ujęcia pokazują wynik oraz dziennik operacji administratora.
      </p>
    </main>
  );
}
