# EventPass

System dystrybucji i weryfikacji biletów elektronicznych w architekturze Progressive Web App (PWA).

## Funkcjonalności

* **Weryfikacja biletów:** Ochrona przed podrobieniem i podwójnym użyciem (kontrola podpisu + blokady wierszy w bazie).
* **Skaner QR:** Przeglądarkowy skaner (`MediaDevices API`, `BarcodeDetector` z fallbackiem na `jsQR` dla iOS/Safari) oraz ręczne wpisanie tokenu.
* **Portfel offline i PDF:** Buforowanie biletów w `localStorage` i Cache Storage (czyszczone przy wylogowaniu) oraz eksport do PDF (A5, `jsPDF`).
* **Przekazywanie i anulowanie:** Natychmiastowe unieważnienie starego biletu i generowanie nowego tokenu.
* **Rezerwacje i RBAC:** Ochrona puli miejsc przed wyścigiem, automatyczne wygaszanie `PENDING` w tle (co 60 s, `SKIP LOCKED`), role `USER`/`ORGANIZER` oraz czasowe uprawnienia weryfikatorów.

## Najważniejsze pliki w repozytorium

* `api/` - backend REST API
* `app/` - frontend PWA
* `compose.yaml` - konfiguracja PostgreSQL 18
* `schema.sql` - schemat bazy danych
* `test_data.sql` - opcjonalne dane testowe (konta, wydarzenia, bilety, logi)


## Konfiguracja

Według  `.env.examle`


## Uruchomienie

### Tryb deweloperski (`dev`)

W katalogach `api/` oraz `app/` uruchom równolegle:

```
npm run dev
```

### Wersja produkcyjna (`build`)

W katalogach `api/` oraz `app/`:


#### 1. Zbudowanie projektu
```
npm run build
```
#### 2. Uruchomienie zbudowanej wersji
* api/

```
npm start
```
* app/ (lokalny podgląd zbudowanego bundla Vite)
```
npm run preview
```

## Uwagi

* **Skaner tylko na urządzeniach mobilnych:** Widok skanera jest dostępny wyłącznie na telefonach (niezależnie od rozmiaru okna przeglądarki).
* **Lokalny HTTPS i instalacja PWA:** `MediaDevices API` wymaga bezpiecznego kontekstu, dlatego dev-serwer używa `mkcert`. Na telefonie pojawi się ostrzeżenie *"Niezabezpieczone"* i pełna instalacja PWA będzie zablokowana do czasu zaufania certyfikatowi `rootCA.pem` (alternatywnie może zadziałać `adb reverse` na `localhost`- nie testowano).