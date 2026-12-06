## Informacje o projekcie

- **Nazwa projektu:** P2P Wallet Web
- **Członkowie zespołu:** Mikołaj Wilczyński
- **Język i technologie:** TypeScript, React i Vite po stronie frontendu oraz Supabase do obsługi kont i danych portfela.

## Krótki opis

P2P Wallet Web to aplikacja internetowa umożliwiająca przesyłanie wirtualnych środków pomiędzy użytkownikami.

- **Jaki problem rozwiązuje aplikacja?** Uproszcza rozliczanie wspólnych wydatków. Odbiorca może udostępnić prośbę o płatność linkiem lub kodem QR, dzięki czemu płatnik od razu widzi odbiorcę, kwotę i tytuł.
- **Kto będzie z niej korzystał?** Osoby rozliczające drobne wydatki ze znajomymi, np. za wspólnie zamówione jedzenie.
- **Dlaczego aplikacja jest potrzebna?** Pozwala w jednym miejscu wysłać prośbę, sprawdzić jej status i odszukać płatność w historii.
- **Jaką podstawową czynność umożliwia?** Wysłanie przelewu P2P do innego użytkownika. Można również sprawdzić saldo i historię oraz utworzyć lub opłacić prośbę o płatność.

## Wymagania środowiskowe

- Node.js 24 (wersja używana w CI) oraz npm, instalowany razem z Node.js.
- Przeglądarka internetowa, np. Firefox, Chrome lub Edge. Automatyczny test przeglądarkowy korzysta z Chromium.
- Do korzystania z kont i portfeli potrzebny jest skonfigurowany projekt Supabase. Testy korzystają z lokalnej, tymczasowej bazy PostgreSQL 17 i wymagają zwykłego konta systemowego.

## Instalacja

1. Pobierz i rozpakuj projekt lub sklonuj repozytorium.
2. Otwórz terminal w katalogu zawierającym plik `package.json`.
3. Zainstaluj zależności zgodnie z wersjami zapisanymi w `package-lock.json`.

```bash
npm ci
```

Aby połączyć aplikację z Supabase, skopiuj `.env.example` do `.env.local`. Ustaw `VITE_SUPABASE_URL` na adres projektu, a `VITE_SUPABASE_ANON_KEY` na jego klucz publiczny (anon lub publishable).

## Uruchomienie aplikacji

```bash
npm run dev
```

Domyślny adres to **http://localhost:5173**. Jeśli port jest zajęty, użyj adresu wyświetlonego w terminalu przez Vite.

## Podstawowe adresy

| Adres | Opis |
| --- | --- |
| `http://localhost:5173/` | Strona główna |
| `http://localhost:5173/login` | Logowanie |
| `http://localhost:5173/register` | Rejestracja |
| `http://localhost:5173/app` | Panel portfela dostępny po zalogowaniu |
| `http://localhost:5173/app/profile` | Profil użytkownika |
| `http://localhost:5173/health` | Stan serwera Vite |

## Przykładowe żądania

Po uruchomieniu aplikacji otwórz `http://localhost:5173/health` w przeglądarce. Aby zobaczyć również status HTTP i nagłówki, wykonaj w terminalu polecenie:

```bash
curl -i http://localhost:5173/health
```

Przykładowy fragment odpowiedzi:

```http
HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8
Cache-Control: no-store

{"status":"ok","application":"P2P Wallet Web"}
```

## Testy

Uruchom testy Vitest z katalogu projektu. Testy interfejsu korzystają z React Testing Library i jsdom, a testy bazodanowe tworzą tymczasowy klaster PostgreSQL 17 i usuwają go po zakończeniu.

```bash
npm test
```

| Katalog | Co sprawdzają testy |
| --- | --- |
| `tests/unit/` | Przeliczanie kwot na grosze, format PLN oraz poprawność danych przelewu i prośby o płatność. |
| `tests/integration/` | Migracje bazy, księgowanie, historię, wycofanie zmian po błędzie, równoczesne płatności i potwierdzenie przelewu po utracie odpowiedzi. |
| `tests/security/` | Izolację danych przez polityki RLS, uprawnienia gościa i użytkownika oraz limity operacji. |
| `tests/endpoint/` | Status HTTP, nagłówki i treść JSON zwracaną przez `GET /health`. |
| `tests/stage1/` | Przekierowania, role i rejestrację. |
| `tests/browser/` | Osobny scenariusz w Chromium, obejmujący odczyt kodu QR, opłacenie prośby i sprawdzenie sald obu użytkowników. |

Aby uruchomić scenariusz przeglądarkowy lokalnie, wykonaj:

```bash
npx playwright install chromium --only-shell
npm run test:browser
```

## Ciągła integracja (CI)

Projekt korzysta z **GitHub Actions**. Konfiguracja znajduje się w pliku **`.github/workflows/ci.yml`**, licząc od głównego katalogu repozytorium. Workflow **P2P Wallet CI** uruchamia się automatycznie po wysłaniu zmian do repozytorium (`push`) oraz przy otwarciu lub aktualizacji pull requestu.

| Krok | Co wykonuje GitHub Actions |
| --- | --- |
| 1. Przygotowanie środowiska | Pobiera kod na maszynę z Ubuntu, ustawia Node.js 24 i instaluje zależności przez `npm ci`. |
| 2. Kontrole kodu i zależności | Uruchamia ESLint (`npm run scan:code`), szuka sekretów przez Secretlint (`npm run scan:secrets`) i sprawdza zależności przez npm audit (`npm run scan:deps`). Próg błędu audytu to poziom wysoki lub krytyczny. |
| 3. Budowanie i testy | `npm run build` sprawdza typy TypeScript i buduje aplikację przez Vite. Następnie `npm test` uruchamia testy Vitest, w tym testy integracyjne i testy polityk dostępu do danych. |
| 4. Sprawdzenie aplikacji przez HTTPS | Instaluje Chromium i wykonuje `npm run stage:check`. Skrypt uruchamia lokalny serwer testowy HTTPS na maszynie CI, wykonuje pasywny skan bezpieczeństwa działającej aplikacji (DAST) i sprawdza płatność przez QR w przeglądarce. |

Wynik widać w zakładce **Actions → P2P Wallet CI** oraz przy pull requeście. Jeśli krok zakończy się błędem, jego log pokazuje polecenie i komunikat błędu. Jeśli powstał plik `test-results/dast.json`, GitHub Actions udostępnia go w podsumowaniu uruchomienia jako **raport-dast** przez 3 dni, również gdy późniejszy test zakończy się błędem.

## Kontrola bezpieczeństwa

Po instalacji zależności (`npm ci`) wykonaj w głównym katalogu projektu:

```bash
npm run scan:code
npm run scan:deps
```

- **Linter bezpieczeństwa.** ESLint z wtyczką `eslint-plugin-security` i parserem TypeScript sprawdza kod aplikacji w `src/`, testy w `tests/`, skrypty JavaScript w `scripts/` oraz konfiguracje Vite i Vitest. Reguły w `eslint.config.js` wykrywają m.in. dynamiczne wyrażenia regularne, użycie `eval` oraz bezpośredni zapis do `innerHTML`. Błąd lub ostrzeżenie powoduje niepowodzenie kroku.
- **Analiza zależności (SCA).** `npm audit` sprawdza wersje bezpośrednich i przechodnich zależności aplikacji oraz narzędzi deweloperskich z `package-lock.json` na podstawie komunikatów bezpieczeństwa rejestru npm. Wymaga dostępu do rejestru. Raport obejmuje wszystkie zgłoszone poziomy ryzyka, a próg zatrzymania CI to `high` lub `critical`.
- **Uruchomienie w CI.** GitHub Actions wykonuje obie analizy po `npm ci` przy każdym `push` oraz przy otwarciu, ponownym otwarciu lub aktualizacji kodu pull requestu. Konfiguracja znajduje się w `.github/workflows/ci.yml`. SCA wykonuje się także po błędzie lintera. Raporty JSON można pobrać przez 7 dni z podsumowania uruchomienia jako artefakt **raporty-bezpieczenstwa**.
