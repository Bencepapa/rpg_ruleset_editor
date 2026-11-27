# RPG core felülvizsgálat és Balzaali próbaterv

Dátum: 2026-11-27. Átvizsgált commit: `6cfb2052f3e509672c3e4a4773646a9fc0fb14fd`.
Repo: https://github.com/Bencepapa/rpg_ruleset_editor

## Cél és hatókör

Az RPG-motor önálló repóban fejlődik; a VoidCrew-integráció későbbi lépés. A cél AD&D-alapokra épülő CUSTOM rendszer, nem szabályhű AD&D-megvalósítás. Balzaali varázslatai megtanulás után ismételten használhatók, mana, komponensek és visszatöltődési idő korlátozza őket. A memorizálás megőrzése legfeljebb más rulesetek opcionális kompatibilitása, nem a Balzaali-fejlesztés feltétele.

A meglévő core megtartható: külön szabályszámításokat, adatdefiníciókat, injektálható RNG-t, eseményeredményeket és validátort ad. Jelenleg azonban a Balzaali-rendszer nem írható le kizárólag új JSON-adatokkal. Előbb néhány általános futásidejű mechanizmust kell implementálni.

## Forrás és frissítési rend

Élő tervezési dokumentum: [A Balzaali DC VARÁZSLATRENDSZERE](https://docs.google.com/document/d/1_AmXdxYM5zjHuUifbVT6iMUAzjIF2E1D/edit).
Az alábbi összefoglaló a 2026-11-27-én elolvasott állapotot rögzíti; nem automatikusan frissülő specifikáció. A hozzáférés nélküli ügynökök ebből dolgozhatnak.

Minden részfeladat előtt az orchestrator:

1. Ha hozzáfér, elolvassa az élő dokumentum releváns részeit, összeveti ezzel a kivonattal.
2. A feladatleírásba bemásolja az aktuális követelmények rövid összegzését, a forráslinket és az ellenőrzés dátumát. A dolgozó ügynök ne csak egy hozzáférhetetlen linket kapjon.
3. Jelöli a változásokat, valamint hogy mely elfogadási teszteket érintik. A már elkészült tesztek megváltoztatása indokolt szabályváltozásból történjen.
4. Ha nem hozzáférhető a forrás, ezt jelzi, és a dátumozott kivonatot használja; nem állítja róla, hogy a legfrissebb.
5. A javaslatokat és a jóváhagyott szabályokat külön kezeli. A dokumentum technikai ötletei nem automatikusan kötelező implementációs megoldások.

## A forrás releváns szabályai önállóan olvasható kivonatban

Azonosítók az alábbi követelményekre és tesztekre hivatkozáshoz:

- B01 – Mana: a varázslatok manát igényelnek. Pihenés regenerálja, manaital növeli. A felolvasott tekercs kivétel, mert elkészítésénél már felhasználták a manát. A pontos regenerációs képlet és manaital-mennyiség nincs rögzítve.
- B02 – Aktiválás: a rendszer ellenőrzi a manát és hozzávalókat, majd sikeres aktiváláskor levonja őket. Az energiamágiához csak mana szükséges. Megtanult varázslat nem fogy el memorizált példányként.
- B03 – Komponensek: 1–2. szinten hétköznapi, 3–4. szinten nem gyakori, 5–6. szinten ritka komponens kell. Egyedi varázslat egyedi komponenst is igényelhet. Típusspecifikus extra hozzávaló például tűzmágiához szén, illúzióhoz szemgolyó.
- B04 – Visszatöltődés: varázslatonként eltérő; egyszerűbb varázslat gyorsabban, erősebb lassabban használható ismét. A portré alatti ikon balról jobbra kivilágosodva jelzi. A konkrét idők még nincsenek megadva.
- B05 – Craft: műhelyben, összegyűjtött alapanyagokból komponensek készülnek. Műhelydíj változó lehet; a 10 arany példa, nem globális kötelező ár. Saját műhely is szerepel a történetben.
- B06 – Egységek: 1 denevérszárny, 1 goblinfül, 3 mocsárszirom, 1 tőzeggomba, 2 Ark gyümölcs vagy 1 mézharmat egy-egy craft-egység. Egy hétköznapi komponens 3, nem gyakori 5, ritka 10 egységbe kerül. Vegyes alapanyagok is összeadhatók. Példa: 3 mocsárszirom + 1 goblinfül + 1 mézharmat = 3 egység = 1 hétköznapi komponens.
- B07 – Készlet: külön komponensnézet, felül három készkomponens-összesítő, alatta alapanyagok rácsa. A 4×6 rács javaslat. Az alapanyagok halmozhatósága eltérhet: például fül/szárny 10, gomba/virág 20 darab.
- B08 – Beszerzés: alapanyag és kész komponens vásárolható, eladható; alapanyag gyűjtögetésből és lootból is származhat. A termőhelyek területfüggők, újratermelődnek; az öt perc példaértékű.
- B09 – Tutorial: a mágikus lövedék induló, csak manát fogyasztó varázslat. A bemutató 10 mana levonását írja le. A műhelyben ismertetik a craftot és adnak kezdő komponenseket. Visszaolvasható súgó: „Balzaali Emlékezete”.

Nyitott szabálydöntések: közös vagy karakterenkénti készlet; mana maximuma és regenerációja; varázslatonként vagy közösen futó cooldown; sikertelen mentődobás/ellenállás esetén költség; megszakított cast költsége; a tekercs komponens- és cooldown-kivételei (a forrás egyértelműen csak a mana kivételét mondja); műhelydíj belépésenként vagy craftonként; részleges craft-egységek kezelése; valós vagy játékidő a regenerációhoz; egyedi komponensek helye a készletnézetben.

## Hogyan történt az ellenőrzés

A nyilvános GitHub-repo sekély klónja helyben, ideiglenes könyvtárban lett átnézve. Nem a futó VoidCrew-ból következtettem a viselkedésre. A célzott futtatás az eredeti `RpgRuntime.ts` fájlt esbuilddel memóriában CommonJS-re bundle-ölte, majd a repo saját `default-ruleset.json` adatát töltötte be. Nem írtam át a motor forrását. Fix `() => 0.5` RNG-t használtam.

Három elkülönített runtime-próba ténylegesen lefutott. Teljes tesztcsomag, böngészős UI-teszt és VoidCrew-integrációs teszt nem futott. A többi észrevétel kódolvasási megállapítás; ezt nem szabad sikeresen lefuttatott regressziós tesztnek nevezni. A mellékelt [reprodukciós szkript](rpg-review-repro.cjs) ugyanazt a három esetet futtatja.

Az RPG-repó gyökérkönyvtárából, telepített függőségekkel futtatható a fent megadott commiton. A pont az aktuális checkoutot jelöli.

```sh
node docs/rpg-review-repro.cjs .
```

## Hibajegyzék

### R01 P1 – Cselekvésképtelen varázsló is varázsolhat – reprodukált

Hely: [RpgRuntime.ts:412](https://github.com/Bencepapa/rpg_ruleset_editor/blob/6cfb2052f3e509672c3e4a4773646a9fc0fb14fd/src/rpg-core/runtime/RpgRuntime.ts#L412).
A castSpell nem ellenőrzi a HP-t és a cselekvést tiltó állapotokat. char_lyra: currentHp=0, activeStatuses=['dead'], memorizált magic_missile. Eredmény: ok=true, 8 sebzés az orcra.

Javítás: közös akcióengedélyezés támadásra, varázslásra és tárgyhasználatra. Elfogadás: tiltott akció nem sebez, nem fogyaszt erőforrást, és konkrét elutasítási okot ad. Ez motorhiba, független a memorizálás későbbi kiváltásától.

### R02 P1 – Célpontellenőrzés előtti fogyasztás – reprodukált

Hely: [RpgRuntime.ts:444](https://github.com/Bencepapa/rpg_ruleset_editor/blob/6cfb2052f3e509672c3e4a4773646a9fc0fb14fd/src/rpg-core/runtime/RpgRuntime.ts#L444).
Nem létező missing_target célponttal a művelet ok=true, a memorizált lista üressé válik, hatás nincs. B02 mana- és komponensköltségeivel ugyanez készletvesztéshez vezetne.

Javítás: előzetes teljes validálás, majd atomi állapotmódosítás. Elfogadás: érvénytelen célpont után az összes erőforrás és cooldown változatlan. A memorizált varázslat tesztje regressziós bizonyíték; a Balzaali-elfogadási teszt már manával és komponensekkel fusson.

### R03 P1 – Duplikált célpont többször kap hatást – reprodukált

Hely: [RpgRuntime.ts:462](https://github.com/Bencepapa/rpg_ruleset_editor/blob/6cfb2052f3e509672c3e4a4773646a9fc0fb14fd/src/rpg-core/runtime/RpgRuntime.ts#L462).
Az orc HP-ját 100-ra állítva és instanceId-ját kétszer átadva ugyanaz a cast két DAMAGE eseményt ad: 100 → 92 → 84. A targetScope sem érvényesül megfelelő célpontellenőrzésként.

Javítás: egyedi, létező, megengedett célpontok; egycélpontos és területi szabályok ellenőrzése. Több találat csak explicit hatásként legyen leírható. A duplikált bemenet elutasítása vagy normalizálása legyen dokumentált és tesztelt.

### R04 P2 – Definiálható, de végre nem hajtott hatásparaméterek – kódolvasás

Hely: `types/ruleset.types.ts` SpellFormula; `runtime/RpgRuntime.ts` castSpell; `engine/rulesEngine.ts:179` és `:182`.
A durationSec és saveNegates nem kap megfelelő runtime-kezelést; az AC-varázslatok értékei státusznévhez kötött hardcode-ok, nem a setBaseAc alapján számolódnak. Így a szerkesztőben beállított érték nem feltétlenül a tényleges viselkedés.

Javítás: időzített hatáspéldányok forrással, lejárattal és paraméterekkel; adatvezérelt módosítók és mentődobás. Nem támogatott paramétert a validátor jelezzen, ne látszódjon működőnek. Az időtartam nem azonos B04 cooldownjával.

### R05 P2 – Hibás import validálása kivételt dobhat – kódolvasás

Hely: [validator.ts](https://github.com/Bencepapa/rpg_ruleset_editor/blob/6cfb2052f3e509672c3e4a4773646a9fc0fb14fd/src/rpg-core/engine/validator.ts#L3).
Sikertelen safeParse után a kód továbbmegy a bundle.classes.map és más közvetlen hozzáférésekre. Hiányzó classes esetén strukturált hibalista helyett kivétel várható.

Javítás: unknown bemenet, sémahiba után visszatérés, referenciaellenőrzés csak validált adaton. Tesztek: üres objektum, hiányzó tömb, rossz típus, duplikált ID és lógó hivatkozás.

## Hiányzó képességek és javasolt bővítések

Ezek nem mind meglévő hibák: több a custom rendszerhez szükséges új funkció.

- Erőforrások (B01–B03): current/max mana, statból számítható maximum, helyreállítás. Varázslat költséglistája: mana + tárgy/komponens mennyiségek. A típus és szint alapértelmezéseit explicit felülbírálás egészítse ki.
- Varázslási modell (B02): learned_spells + costs + cooldown legyen a Balzaali-mód. A core ne kényszerítse a memorizálást, a mage/cleric felosztást vagy a konkrét varázslat-ID-ket minden rulesetre.
- Készlet és tárgyhasználat (B03, B07): az ItemDef katalógusbejegyzés nem birtokolt tárgypéldány. A useItem jelenleg nem bizonyítja a birtoklást, nem fogyaszt mennyiséget/töltetet. Kell készletállapot és atomi tranzakció; ha a host birtokolja a készletet, a szerződés akkor is akadályozza meg a részleges végrehajtást. Önálló demóhoz célszerű tiszta készletmodul a repóban.
- Cooldown és hatásidő (B04): injektált szimulációs óra, külön castDuration, cooldown és effectDuration. Ne UI-timer legyen a szabály autoritása. Szüneteltethető és léptethető tesztidő szükséges.
- Craft (B05–B06): receptek, alapanyag-egységértékek, műhelyfeltétel, ár és tervezett fogyasztás. Előnézet → validálás → egy tranzakció. Ne vesszen el tört egység vagy maradék. A felhasználási sorrend legyen determinisztikus; zárolható küldetéstárgy/ritka alapanyag.
- Világkapcsolat (B08): a core recepteket és loot-szabályokat kezelhet, a host adja a műhely elérhetőségét, lelőhelyeket, térképet és időt. A konkrét képrács vagy 3D termőhely nem core-felelősség.
- Mentés: séma- és ruleset-verzió, stabil példányazonosítók, mana/készlet/cooldown/aktív hatások; migráció és bemeneti validálás. Determinisztikus replayhez RNG-állapot vagy a dobások naplója is kell. A jelenlegi serialize/hydrate egyszerű állapotmentés nem teljes szerződés ehhez.
- Csomaghatár: külön core és editor belépési pont. A jelenlegi index React editort és Zustand store-t is exportál. A default bundle betöltése ne editor-store függőség legyen. Későbbi integrációhoz verziózott API és események, nem a teljes alkalmazás beemelése szükséges.

Javasolt akciófolyamat: request → caster/célpont/szabály ellenőrzés → költség és feltétel ellenőrzés → végrehajtási terv → egyetlen állapottranzakció → eredményesemények. Sikertelen előellenőrzés sem állapotot, sem RNG-t ne változtasson. A mentődobással kivédett, de érvényesen elsütött varázslat költségét külön játékszabály határozza meg.

## Böngészőből indítható Balzaali próbalabor

Igen, érdemes vizuális próbát készíteni a repo saját alkalmazásában. A javaslat statikus GitHub Pages-kompatibilis, helyben a böngészőben futó labor. Az alappróbához nem kell backend, fiók vagy VoidCrew. A weboldal megnyitása után egy „Balzaali próbalabor” gomb indítsa; bejelentkezés csak későbbi közös mentéshez kellene.

Két használati mód legyen ugyanazon core fölött:

1. Vezetett forgatókönyvek: egyenként indítható esetek, „Következő lépés”, „Automatikus lejátszás”, „Újrakezdés”, valamint az összes próba futtatása. Elvárt és tényleges állapot összehasonlítása, siker/hiba jelölés.
2. Szabad kísérletezés: mana, készlet, célpont, seed és tesztidő állítható; a felhasználó akciógombokkal kísérletezik. Ez nem automatikusan teszt: külön jelölje, ha nincs hozzá elvárt kimenet.

### Mit lásson a felhasználó

- Karakterkártya HP-val, manával, állapotokkal; célpontkártyák HP-val, ellenállással.
- Varázslatkártyák költséggel, komponensigénnyel és visszatöltődéssel. Tiltott akciónál konkrét ok: például „Hiányzik 1 szén”.
- Előtte/utána készlet, külön színnel a levonás és hozzáadás.
- Olvasható akciónapló: feltételek, költség, dobásképlet, dobásonkénti értékek, módosítók, ellenállás, tényleges hatás. Amelyik varázslat nem igényel találati dobást, ahhoz ne találjon ki a UI dobást.
- A dobás részletei a core eredményéből származzanak, a UI ne dobjon újra és ne számolja újra saját képlettel a sebzést. Ehhez bővített, strukturált resolution trace kell.
- Szünet, +1 másodperc, „Ugrás a következő eseményhez”, valamint rögzített seed / új seed. Tesztidő és animáció ideje váljon külön.
- Exportálható JSON-jelentés: build/commit, ruleset-verzió, forgatókönyv-verzió, seed, akciók, eredmények, állapotkülönbség. Import/replay esetén a verzióeltérést jelezze.

Nem kell első körben 3D csatajelenet. Kártyák, sávok, rövid hatásanimációk és jól látható dobások már hitelesen szemléltetik a motort. A vizuális csomagolás ne helyettesítse az automatikus állapotellenőrzéseket.

### Első forgatókönyvek és elfogadási eredmények

Az alábbi számpéldák TESZTFIXTÚRÁK, nem jóváhagyott balanszértékek. A mágikus lövedék 10 manája a tutorialból származik; a többi itt választott példa.

| Próba | Kezdőállapot és akció | Elvárt eredmény |
| --- | --- | --- |
| T01 Energiamágia | 30 mana, megtanult lövedék, 10 mana költség, 2 s tesztcooldown | Mana 20; komponens változatlan; hatás egyszer; memorizált példány nem kell |
| T02 Nincs mana | 9 mana, ugyanaz a varázslat | Elutasítás; HP/készlet/cooldown/RNG változatlan |
| T03 Tűzvarázslat | 30 mana, 1 hétköznapi komponens, 1 szén; költség 15 mana + ezek | Mana 15, mindkét hozzávaló 0, pontosan egy hatás |
| T04 Hiányzó extra | T03 szén nélkül | Elutasítás; a mana és általános komponens sem fogy |
| T05 Cooldown | T01 után azonnali új cast, majd időléptetés lejáratig | Először elutasítás, lejáratkor újra engedélyezett |
| T06 Tekercs | 0 mana, 1 megfelelő tekercs | Siker és tekercs 0; újabb használat elutasítva. Egyéb költségek a jóváhagyott tekercsszabály szerint |
| T07 Vegyes craft | 3 mocsárszirom + 1 goblinfül + 1 mézharmat, elérhető műhely | 1 hétköznapi komponens; pontos fogyasztás és előnézet |
| T08 Sikertelen craft | Hiányzó egység, pénz vagy műhely, külön esetek | Sem pénz, sem alapanyag nem fogy; konkrét hibajelzés |
| T09 Pihenés/manaital | Részben üres mana | Jóváhagyott képlet szerinti helyreállítás, maximum betartása, ital egyszer fogy |
| T10 Akcióvédelmek | Halott caster, nem létező célpont, duplikált célpont | R01–R03 elvárt elutasítása/normalizálása; nincs véletlen többszörözés |
| T11 Mentés/visszatöltés | Aktív cooldown és részben fogyott készlet közben mentés | Betöltés után ugyanaz az állapot és hátralévő játékidő |
| T12 Időzített hatás | Meghatározott időre AC-módosítás | Alkalmazáskor változik, lejáratkor visszaáll; stacking szabály tesztelve |

Ugyanezek a forgatókönyvek legyenek headless tesztként is futtathatók. A vizuális labor ugyanazt a scenario-runnert és core-t hívja, ne egy külön, kedvező eredményt bemutató demómotort. A jelenlegi QuickTest/batch simulator felületét érdemes kiindulópontnak használni, a forgatókönyveket tiszta TS modulokban tartva.

## Javasolt megvalósítási sorrend az önálló repóban

1. R01–R03 regressziós tesztek és javítás; R05 importvalidálás. Közös akcióellenőrzés, állapotváltozás nélküli elutasítás.
2. Balzaali fixture ruleset és mana/készlet/költség támogatás. T01–T04, T06. A fixture értékei jól elkülönüljenek az éles balansztól.
3. Injektált óra, cooldown, verziózott mentés; T05, T09, T11. Időzített hatások és R04 külön, tesztelt lépésben.
4. Craft-tranzakció és T07–T08; nyitott szabálydöntések rögzítése.
5. Közös forgatókönyv-runner, vizuális labor, trace és jelentésexport. A minimális T01–T04 UI már a 2. lépés után elkészülhet, nem kell minden modulra várni.
6. Saját repo build/typecheck/tesztek és Pages böngészős ellenőrzés. Ezután motor/editor csomaghatár és később VoidCrew-adapter.

Késznek akkor tekinthető az első Balzaali-próba, ha egy fejlesztői környezet nélküli felhasználó megnyitja a telepített oldalt, elindít legalább egy sikeres és egy elutasított varázslást, látja az okokat és állapotváltozásokat, megismétli ugyanazzal a seeddel, majd exportálható jelentést kap. Ettől külön feltétel a teljes tesztmátrix sikeres lefutása.
