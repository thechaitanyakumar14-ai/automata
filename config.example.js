'use strict';
// Is file ko config.js naam se copy karein, phir database ki details bharein. config.js Git mein nahi jati.
module.exports = {
  // Database: helper tables aur target tables dono isi mein hain. PASSWORD KHUD BHAREIN.
  db: {
    host: process.env.AGROMET_DB_HOST || '',
    port: +(process.env.AGROMET_DB_PORT || 3306),
    user: process.env.AGROMET_DB_USER || '',
    password: process.env.AGROMET_DB_PASSWORD || '',    // <-- yahan password likhein
    database: process.env.AGROMET_DB_NAME || 'igkv_cropdoctor',
  },
  port: +(process.env.AGROMET_PORT || 4100),            // http://localhost:4100
  stateLgCode: 22,                                      // Chhattisgarh
  language: { hi: 1, en: 2 },
  advisoryType: { general: 3, message: 4, agromet: 5, warning: 6, activities: 8, weather: 9, other: 1 },
  fruitGroupId: 1,                                      // "Fruit & vegetable" section -> cat_id
  animalGroupId: 6,                                     // "Animal husbandry" section -> cat_id
  // 'percent' = PDF jaisa (25), 'okta' = 0-8 (25% -> 2)
  cloudUnit: 'percent',
  // "Sowing / Vegetative" mein se kaunsi stage: 'first' ya 'last'
  stagePick: 'first',
  // PDF ka naam -> helper table ki ID, jab naam seedha match na ho. crop = m_crop.crop_id, groups = m_crop_group.crop_group_id
  cropAlias: {
    rice: { crop: 1 }, paddy: { crop: 1 }, धान: { crop: 1 },
    'minor millets': { groups: [10] }, 'minor millet': { groups: [10] }, millets: { groups: [10] }, 'लघु धान्य': { groups: [10] }, 'लघु धान्य फसल': { groups: [10] }, 'लघु धान्य फसलें': { groups: [10] },
    'pulses and oilseeds': { groups: [4, 5] }, 'pulses and oilseeds crops': { groups: [4, 5] }, 'दलहन एवं तिलहन': { groups: [4, 5] }, 'दलहनी एवं तिलहनी फसलें': { groups: [4, 5] },
    pulses: { groups: [5] }, oilseeds: { groups: [4] },
  },
  // PDF ki stage -> crop_stages.id
  stageAlias: { nursery: 10, 'नर्सरी': 10, tillering: 3, 'कंसे': 3, transplanting: 11, 'रोपाई': 11, 'pod formation': 5, 'grain filling': 6, harvesting: 8, 'कटाई': 8 },
};
