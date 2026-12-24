# Agromet PDF Import

PDF upload karo, data nikalta hai, IDs helper tables se milti hain, aur aapki tables mein insert hota hai.
Internet nahi chahiye. Node.js 18 ya naya chahiye. Zip mein `node_modules` saath hai; server par internet na ho to zip hi le jayein.

## Shuru karein
0. GitHub se liya ho to pehle `npm install` chalayein.
1. `config.example.js` ko `config.js` naam se copy karein aur database host, user, password bharein.
2. `pdf_path.txt` banayein aur usmein PDF ka path likhein.
3. `node index.js --check` : sirf jaanch, insert nahi.
4. `node index.js` : database mein insert.

Chalane par station ki list aati hai: ID likhein, usi station par data jayega. 0 = PDF se apne aap. List ke bina: `node index.js --station=9` ya `--station=auto`.

Upload screen chahiye to `node server.js`, phir http://localhost:4100

## Bahut saari PDF / poora automatic
    node cli.js sql <folder>       har PDF ki SQL file (output/)
    node cli.js insert <folder>    sab PDF insert
    node cli.js watch <folder>     folder mein PDF daalte hi insert, phir done/ ya failed/ mein
    node cli.js refresh            helper tables badalne par lookups.json update (sirf bina-DB mode ke liye)

`insert` aur `watch` bina preview ke insert karte hain. Error ho to kuch insert nahi hota; chetavni (warning) par insert ho jata hai.

## Backend se jodna
    const agromet = require('./agromet/src');
    const result = await agromet.extract(pdfBuffer);   // preview, errors, warnings
    const id = await agromet.insert(result);           // ek hi transaction

## config.js ke options
- `cropAlias`, `stageAlias`: PDF ka naam helper table se match na ho to yahan jodein
- `stagePick`: "Sowing/Vegetative" mein pehli (`first`) ya aakhri (`last`) stage
- `cloudUnit`: `percent` (PDF jaisa) ya `okta` (0-8)

## Kaunse PDF format chalte hain (format apne aap pehchana jata hai)
- **Jagdalpur**: "Bulletin No. 98", Hindi (Kruti Dev) + English
- **Raipur (Mausam CG)**: "वर्ष: 34 क्रमांक: 93 दिनांक 21.11.2025", sirf Hindi. क्रमांक = bulletin_no. Shuru ke panno se sirf pichhle dinon ka mausam (ausat) liya jata hai, baaki zile wale panno se.

- **Raipur Data Centre**: "Daily Weather Data of June-2026", roz ka mausam, ek line = ek din. Chalane par table puchta hai (`--table=weather_forecast` ya `--table=weather_observation`). Wahi din pehle se ho to usi row ko badalta hai. Issue date nayi rows mein agle mahine ki 1 tareekh.

  Scan (photo) wali yahi PDF bhi chalti hai: OCR project mein hi hai (`vendor/tesseract`, internet nahi chahiye). Chitthi wala panna apne aap chhoot jata hai. Padhi gayi table screen par aati hai; jo value saaf na ho us par `*` lagta hai aur insert se pehle poocha jata hai. Scan ki hui advisory (Hindi text) nahi padhi jati.

- **IMD "Print Page"** (Raipur, April / July 2025 ki kuch PDF): har zila alag, sirf Hindi, hawa ki disha degree mein (8 dishaon mein badli jati hai). `src/parserMeghdoot.js`
- Raipur ki PDF ke saath laga saar ("AGROMET ADVISORY SERVICE", English / Hindi) bhi padha jata hai: Raipur zile ki English rows usi se aati hain.

## Data na mile to
Insert rukta nahi: jo cheez PDF mein na mile (zila, fasal, bulletin number, forecast ki value) wo NULL jati hai aur Warning aati hai. Stage table mein na ho to sabse kareeb wali stage lagti hai (`src/mapper.js`: STAGE_WORDS, nearStage). Sirf station ya koi bhi date na milne par, ya PDF padhi hi na ja sake to insert nahi hota.
Raipur ka chhota bulletin (3 panne, sirf Raipur ka forecast) bhi chalta hai.

## Kya insert hota hai
imd_advisory_main, imd_advisory_detail (language_id 1 Hindi, 2 English), weather_forecast, weather_forecast_summary, weather_observation_summary, weather_observation.

weather_observation: PDF mein roz ki value nahi, sirf range hoti hai, isliye ek PDF = ek row. observation_date = avadhi ki aakhri date.
max_temperature, relative_humidity_1, wind_speed = range ki sabse badi value; min_temperature, relative_humidity_2 = sabse chhoti.
Avadhi (from_date, to_date) imd_advisory_main mein hai: wahi dates mili to wahi id, warna nayi row (bulletin_no NULL).

Override: `node index.js` par wahi bulletin (station + number + date) pehle se ho to uska purana data hat kar PDF ka data aata hai, id wahi rehti hai. DB mein haath se kiye badlav bhi hat jate hain. `cli.js` aur upload screen override nahi karte.

`optional-bulletin-key.sql`: sirf tab, jab bulletin number har saal dobara 1 se shuru hota ho.
