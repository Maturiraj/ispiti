# Maturiraj/ispiti

Discere, ispitni simulatori i ocjenjivanje.

Ovo je modul aplikacije Maturiraj. Paketi, okvir i zaključane verzije modula su u [app](https://github.com/Maturiraj/app), koji mora biti kloniran pokraj ovog repozitorija, na grani `plan/v1-integracija`.

## Opseg

- Mape: `app/api/ai-simulator/`, `app/api/discere/`, `app/api/sim/`, `app/discere/`, `app/engleski-simulator/`, `app/test-sim/`, `components/discere/`, `components/engleski-simulator/`, `components/simulator/`, `lib/data/engleski-simulator/`, `lib/discere/`, `lib/engleski-simulator/`, `lib/exam-secrets/`, `lib/sociologija/`, `public/discere/`, `public/engleski-hero/`, `public/engleski-simulator/`, `public/matematika-hero/`, `public/sim/`, `scripts/qa/`.
- Pojedinačne datoteke: još 38, popis je u `../app/integration/ownership.json`.
- Uvoz `@/...` može voditi u drugi modul. Vlasnika pokazuje `../app/integration/ownership.json`, a tuđu datoteku mijenjaj u njezinu repozitoriju.
- Rješenja i razrade ostaju na poslužitelju. Prije izmjene ruta, ocjenjivanja ili podataka ispita pročitaj odgovarajući dio `docs/ADR-001-ispitni-podaci.md`.
- Porast u `scripts/security/exam-secret-baseline.json` traži izričito odobrenje.

## Provjera

Jednom pokreni `npm ci` u `../app`, zatim iz ovog repozitorija:

```
node ../app/scripts/integration/provjeri-modul.mjs discere engleski-simulator hrvatski-simulator mat-simulator security
```

- Bez područja pokreće sve testove aplikacije.
- `--dev` pokreće aplikaciju i prati izmjene.

## Rad

- Jedan zadatak, jedna grana (`feat/`, `fix/` ili `chore/`), PR prema `main`. Ne spajaj bez izričitog zahtjeva.
- PR se spaja opcijom *Create a merge commit*, jer `app` pamti točan commit.
- Nakon spajanja `app` preuzima verziju: `npm run sastavi -- --zakljucaj ispiti` i PR u `app`.
- Traži simbol (`rg -l`), zatim čitaj samo potreban raspon redaka.
- `.rgignore` iz pretrage izostavlja velik sadržaj. Kad mijenjaš sadržaj, dodaj `--no-ignore` i usku putanju.
