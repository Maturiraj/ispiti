# Uvoz ispita u zajednički kostur

Predmet se dodaje podacima. Zapis ispita dolazi iz privatnog repozitorija `ispitna-baza`, a
`scripts/qa/uvezi-ispit.mjs` iz njega izrađuje javni i tajni dio.

```bash
# iz sastavljene aplikacije (.sastavi/ispiti-…), za jedan ispit ili cijelu mapu predmeta
node scripts/qa/uvezi-ispit.mjs ../ispitna-baza/FIZ --provjeri
node scripts/qa/uvezi-ispit.mjs ../ispitna-baza/FIZ --javno . --tajno ../ispitna-baza/tajno
```

| Dio | Mjesto |
| --- | --- |
| Zadaci bez rješenja | `content/<predmet>/exams/<ključ>.json` |
| Slike i snimke | `public/sim/<predmet>/<ključ>/`, naziv je otisak sadržaja |
| Popis ispita | `content/discere/<predmet>/index.json` |
| Rješenja | `<tajno>/<predmet>/<ključ>.json`, aplikacija ih čita iz mape `ISPITNA_BAZA_TAJNO` |

Izvor je samo zapis u `ispitna-baza`. Ni javni ni tajni dio ne spremaju se u javne repozitorije, nego
se uvoze pri svakom sastavljanju aplikacije. Umjesto mape predmeta može se zadati cijela baza.

Rješenja se ne zapisuju u git repozitorij, osim u `ispitna-baza` ili zanemarenu mapu. Bez tajnog
dijela ruta ispit ne otvara: „Ovaj ispit još nije objavljen.”

## Kad uvoz staje

Ispit se ne zapisuje i skida se s popisa ako nedostaje zadatak s popisa oznaka iz knjižice, odgovor,
bod, kriterij, stranica, prilog ili njegov opis, ako se zbroj bodova ne slaže, ako je formula
neispravna, polje nepoznato, ključ sporan ili stanje nije `potvrđeno`. Ispis navodi sve što
nedostaje. Ostali rokovi iz iste mape uvoze se dalje.

## Zapis (`shema: 1`)

Jedna datoteka `.jsonl` je jedan ispit. Prvi redak opisuje ispit, a svaki sljedeći jedan zadatak.

**Ispit:** `zapis: "ispit"`, `shema`, `ispit`, `predmet`, `razina` (`A`, `B` ili `null`), `godina`, `rok`
(`I`, `II`, `zimski`), `trajanjeMin`, `bodova`, `oznake`, `verzija`, `izvor` (`url`, `knjizica`,
`knjizicaSha256`, `kljuc`, `kljucSha256`, `dohvaceno`), po potrebi `dijelovi` (`naziv`, `minuta`, `oznake`)
i `knjizicaFormula` (popis stranica: `datoteka`, `sha256`).

**Zadatak:** `zapis: "zadatak"`, `oznaka`, `vrsta`, `pitanje`, `bodovi`, `tema`, `stranica`,
`kljucStranica`, `stanje`; po potrebi `ishodi`, `objasnjenje`, `skupina`, `prilozi`, `polazniTekst`,
`izvorTeksta`, `kod`, `tablica`, `tekstNakonPriloga`, `jezik`, `sporno`.

| Vrsta | Dodatna polja | Bodovanje |
| --- | --- | --- |
| `izbor` | `ponudeno` (tekst ili slika), `odgovor: "D"` | automatski |
| `visestruki_izbor` | `ponudeno`, `odgovor: ["A", "C"]`, `bodovanje` | `po odgovoru` ili `sve ili ništa`, prema službenom ključu |
| `povezivanje` | `lijevo`, `desno`, `odgovor: {"1": "C"}` | automatski, po paru |
| `redoslijed` | `stavke`, `odgovor: ["2", "1"]` | automatski, sve ili ništa |
| `dopuna` | `praznine`, `ponudaRijeci`, `odgovor: {"1": ["…"]}` | automatski, po praznini |
| `tocno_netocno` | `tvrdnje`, `odgovor: {"1": true}` | automatski, po tvrdnji |
| `kratki` | `odgovor: {prihvaca, tolerancija, jedinica}` | automatski |
| `produzeni`, `esej` | `kriteriji: [{tekst, bodovi}]`, `uzorak`, `crtez` | samoprocjena prema kriterijima |
| `produzeni`, računski | i `rezultat: {prihvaca, tolerancija, jedinica}` | rezultat se prepoznaje i predlaže zadnji kriterij, bodove procjenjuje učenik |
| `skupina`, `slusanje` | nadređeni zapis; zadaci ga navode u polju `skupina` | zbroj zadataka |

Formula i indeks pišu se u LaTeX-u između znakova `$`, a znak dolara kao `\$`. Običan broj ne treba
formulu. Podebljano je `**tekst**`. Podržane su naredbe iz `lib/discere/rich-text.js`. Opis slike mora
biti dovoljan za rješavanje, ali ne smije otkriti odgovor.

## Zapis ispitne baze

Datoteke iz `ispitna-baza` s jednim retkom po čestici prepoznaju se same, a pretvara ih
`zapis-baze.mjs`. Stavke 43.1, 43.2… postaju jedno povezivanje, a susjedni zadaci s istim polaznim
tekstom skupina. Pretvarač ništa ne dopunjuje. Pregled praznina za cijeli predmet:

```bash
node scripts/qa/uvezi-ispit.mjs ../ispitna-baza/HRV --provjeri --sazetak
```

## Provjera u pregledniku

`scripts/qa/uvoz-visual.mjs` riješi cijeli ispit na 390 i 1280 px. Provjerava da rješenje ne stigne
prije predaje, nastavak nacrta nakon osvježavanja, bodove i spremanje. Snimke zatim usporedi s knjižicom.

## Objava

Predmet se učenicima otvara tek kad mu u `lib/discere/subject-registry.js` status postane `active`.
Do tada je uvezen ispit vidljiv samo izvan produkcije.
