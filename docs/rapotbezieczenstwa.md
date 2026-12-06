# Etap 5 — analiza bezpieczeństwa P2P Wallet Web

**Wynik lokalny z 6 grudnia 2026 r.** ESLint zakończył analizę bez zgłoszeń. Zarówno `npm run scan:deps`, jak i osobne wywołanie `npm audit` zwróciły `found 0 vulnerabilities`. Vitest zaliczył wszystkie 46 testów.

## Uruchomienie lokalne na Arch Linux

| Polecenie | Wynik z terminala |
| --- | --- |
| `npm ci` | npm dodał 293 pakiety i objął audytem 294. Instalacja trwała 5 s. Ostrzeżenie `deprecated` dla `whatwg-encoding@3.1.1` dotyczyło wycofania pakietu z użycia. Audyt zgłosił 0 podatności. |
| `npm test` | Vitest 4.1.12 zaliczył 46 z 46 testów w 10 plikach w 2,65 s. Wśród nich były 2 testy dostępu i 4 testy limitów operacji. |
| `npm run scan:code` | ESLint z opcją `--max-warnings=0` sprawdził kod aplikacji, skrypty, testy i konfiguracje Vite oraz Vitest. W terminalu nie pojawiły się błędy ani ostrzeżenia. |
| `npm run scan:deps` | `npm audit --audit-level=high` zgłosił 0 znanych podatności. |
| `npm audit` | Powtórzenie audytu bez jawnego progu dało ten sam wynik. |

## Raport zgłoszeń

W tabeli ujęto wynik każdego narzędzia. Przy zerowej liczbie zgłoszeń pola identyfikatora oraz lokalizacji konkretnego problemu pozostają puste.

| Narzędzie | Identyfikator | Biblioteka i wersja lub plik i linia | Opis ryzyka | Decyzja | Sposób weryfikacji |
| --- | --- | --- | --- | --- | --- |
| ESLint + eslint-plugin-security | — | — | 0 zgłoszeń w zakresie włączonych reguł. | Bez poprawek w kodzie aplikacji. | Uruchomić `npm run scan:code` |
| npm audit (SCA) | — | — | 0 zgłoszeń w bazie rejestru dla wersji zapisanych w lockfile w dniu analizy. | Bez aktualizacji zależności. | Uruchomić `npm run scan:deps` |
