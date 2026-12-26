// Pretvarač zapisa iz repozitorija ispitna-baza (jedan redak po čestici) u zapis uvoznika.
//
// Ne nagađa i ne dopunjuje: podatak kojega nema ostaje prazan, pa ga uvoznik prijavi.
// Čestice 43.1, 43.2… postaju jedno povezivanje, a zadaci s istim polaznim tekstom skupina.

const RAZINA = /^(\d{4})-(II|I|zimski)([AB])?$/

/** Je li datoteka u obliku ispitne baze, a ne već u obliku uvoznika (`zapis`). */
export const jeZapisBaze = zapisi => zapisi.length > 0 && zapisi.every(zapis => zapis?.vrsta && !zapis.zapis)

const nadredeni = broj => broj.split('.')[0]
const popisOdgovora = odgovor => Array.isArray(odgovor) ? odgovor : [odgovor]
const ponuda = ponudeno => Object.entries(ponudeno ?? {}).map(([oznaka, tekst]) => typeof tekst === 'string' ? { oznaka, tekst } : { oznaka, ...tekst })

/**
 * @param {object[]} zapisi
 * @param {{ predmet: string }} putanja  predmet iz mape u kojoj je datoteka
 */
export function izBaze(zapisi, { predmet }) {
  const zaglavlje = zapisi.find(zapis => zapis.vrsta === 'ispit')
  const tekstovi = new Map(zapisi.filter(zapis => zapis.vrsta === 'polazni tekst').map(zapis => [zapis.id, zapis]))
  const cestice = zapisi.filter(zapis => !['ispit', 'polazni tekst', 'Izuzeto'].includes(zapis.vrsta))
  const [, godina, rok, razina] = RAZINA.exec(zaglavlje?.id ?? cestice[0]?.ispit ?? '') ?? []
  const izvor = cestice[0]?.izvor ?? {}
  const zadatci = []
  const oznakeZadatka = new Map()

  function prilozi(zapis) {
    if (!zapis.slika) return {}
    return { prilozi: [zapis.slika].flat().map(slika => ({ vrsta: 'slika', nositelj: 'NCVVO', ...(typeof slika === 'string' ? { datoteka: slika, alt: zapis.slika_opis } : slika) })) }
  }

  function zadatak(cestica) {
    const osnovno = {
      zapis: 'zadatak', oznaka: cestica.broj, pitanje: cestica.pitanje || `${cestica.broj}. zadatak`, bodovi: cestica.bodovi,
      tema: cestica.tema, stranica: cestica.izvor?.stranica, kljucStranica: cestica.izvor?.kljuc_stranica, stanje: cestica.stanje,
      ...(cestica.objasnjenje ? { objasnjenje: cestica.objasnjenje } : {}), ...prilozi(cestica),
    }
    const odgovor = cestica.odgovor
    switch (cestica.vrsta) {
      case 'Izbor': case 'Alternativni izbor': case 'Dopunjavanje':
        if (cestica.ponudeno) {
          return { ...osnovno, vrsta: 'izbor', ponudeno: ponuda(cestica.ponudeno), odgovor, ...(/\|/.test(odgovor) ? { sporno: 'više oznaka u ključu' } : {}) }
        }
        return { ...osnovno, vrsta: 'kratki', odgovor: odgovor ? { prihvaca: popisOdgovora(odgovor) } : undefined }
      case 'Višestruki izbor':
        return { ...osnovno, vrsta: 'visestruki_izbor', ponudeno: ponuda(cestica.ponudeno), odgovor: odgovor ? popisOdgovora(odgovor) : undefined, bodovanje: cestica.bodovanje }
      case 'Kratki odgovor':
        return { ...osnovno, vrsta: 'kratki', odgovor: odgovor ? { prihvaca: popisOdgovora(odgovor) } : undefined }
      case 'Produženi odgovor': case 'Esej': case 'Sažetak':
        return { ...osnovno, vrsta: cestica.vrsta === 'Esej' ? 'esej' : 'produzeni', kriteriji: cestica.kriteriji, ...(cestica.rezultat ? { rezultat: cestica.rezultat } : {}) }
      default:
        return { ...osnovno, vrsta: cestica.vrsta }
    }
  }

  function povezivanje(stavke) {
    const [prva] = stavke
    const oznaka = nadredeni(prva.broj)
    // Zajedničko je potpuno samo ako je potpuno na svakoj stavci.
    const sve = polje => stavke.every(stavka => stavka[polje]) ? prva[polje] : undefined
    return {
      ...zadatak({ ...prva, broj: oznaka, tema: sve('tema'), stanje: stavke.find(stavka => stavka.stanje !== 'potvrđeno')?.stanje ?? prva.stanje }),
      vrsta: 'povezivanje', bodovi: stavke.reduce((sum, stavka) => sum + stavka.bodovi, 0),
      ponudeno: undefined, lijevo: stavke.map(stavka => ({ oznaka: stavka.broj, tekst: stavka.stavka })), desno: ponuda(prva.ponudeno),
      odgovor: Object.fromEntries(stavke.filter(stavka => stavka.odgovor).map(stavka => [stavka.broj, stavka.odgovor])),
    }
  }

  // Niz susjednih čestica koje dijele barem jedan polazni tekst.
  let skupina = null
  for (let index = 0; index < cestice.length; index += 1) {
    const cestica = cestice[index]
    const vezani = (cestica.polazni_tekst || '').split('|').filter(Boolean)
    if (!vezani.length) skupina = null
    else if (!skupina?.tekstovi.some(id => vezani.includes(id))) {
      skupina = { oznaka: vezani[0].split('-').at(-1), tekstovi: [] }
      zadatci.push({ zapis: 'zadatak', vrsta: 'skupina', oznaka: skupina.oznaka, pitanje: 'Pročitaj polazni tekst i riješi zadatke.', tema: cestica.tema, stranica: cestica.izvor?.stranica, stanje: 'potvrđeno' })
      skupina.zapis = zadatci.at(-1)
    }
    for (const id of vezani) {
      if (skupina.tekstovi.includes(id)) continue
      skupina.tekstovi.push(id)
      const tekst = tekstovi.get(id)
      skupina.zapis.polazniTekst = [skupina.zapis.polazniTekst, tekst?.tekst].filter(Boolean).join('\n\n')
      if (tekst?.slika) skupina.zapis.prilozi = [...(skupina.zapis.prilozi ?? []), ...prilozi(tekst).prilozi]
    }
    const uSkupini = zapis => ({ ...JSON.parse(JSON.stringify(zapis)), ...(skupina ? { skupina: skupina.oznaka } : {}) })
    if (cestica.vrsta === 'Povezivanje') {
      const stavke = cestice.filter(item => item.vrsta === 'Povezivanje' && nadredeni(item.broj) === nadredeni(cestica.broj))
      zadatci.push(uSkupini(povezivanje(stavke)))
      for (const stavka of stavke) oznakeZadatka.set(stavka.broj, nadredeni(stavka.broj))
      index += stavke.length - 1
    } else {
      zadatci.push(uSkupini(zadatak(cestica)))
      oznakeZadatka.set(cestica.broj, cestica.broj)
    }
  }

  const izuzete = zapisi.filter(zapis => zapis.vrsta === 'Izuzeto').map(zapis => zapis.broj)
  const oznake = zaglavlje?.oznake?.filter(oznaka => !izuzete.includes(oznaka))
  return [JSON.parse(JSON.stringify({
    zapis: 'ispit', shema: 1, ispit: zaglavlje?.id ?? cestice[0]?.ispit, predmet: zaglavlje?.predmet ?? predmet, razina: razina ?? null,
    godina: godina ? Number(godina) : undefined, rok, trajanjeMin: zaglavlje?.trajanje_min, bodova: zaglavlje?.bodova, verzija: zaglavlje?.verzija ?? '1',
    // Stavka povezivanja koje nema u retcima ostaje pod svojom oznakom, pa je uvoznik prijavi.
    oznake: oznake && [...new Set(oznake.map(oznaka => oznakeZadatka.get(oznaka) ?? oznaka))],
    dijelovi: zaglavlje?.dijelovi?.map(dio => ({ ...dio, oznake: [...new Set(dio.oznake.map(oznaka => oznakeZadatka.get(oznaka) ?? oznaka))] })),
    knjizicaFormula: zaglavlje?.knjizica_formula,
    izvor: {
      url: izvor.url, knjizica: izvor.datoteka, knjizicaSha256: izvor.knjizica_sha, kljuc: izvor.kljuc_datoteka ?? 'službeni ključ', kljucSha256: izvor.kljuc_sha,
      dohvaceno: zaglavlje?.dohvaceno ?? `paket ${izvor.paket}`,
    },
  })), ...zadatci]
}
