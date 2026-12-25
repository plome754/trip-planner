// 帳號或專案改名時要一起改：contact 是聯絡方式（網址或 email），source 是原始碼網址。會顯示在「關於」頁
const SITE = { contact: 'https://github.com/plome754/trip-planner/issues', source: 'https://github.com/plome754/trip-planner' };

// 各國資料。
// office / main / sos：外交部領事事務局「駐館位置及聯絡資訊」頁面，2026-12-25 查詢。
// 港澳：領事局 np-53-1 頁面所列陸委會辦事處緊急電話。
// police / ambulance：各國通用緊急號碼，未逐一對照官方頁面。
const COUNTRIES = {
  JP: { name: '日本', cur: 'JPY', tz: 'Asia/Tokyo', lang: 'ja', plug: 'A', police: '110', ambulance: '119', office: '台北駐日經濟文化代表處', main: '+81-3-3280-7811', sos: ['+81-80-1009-7179', '+81-80-1009-7436'] },
  KR: { name: '韓國', cur: 'KRW', tz: 'Asia/Seoul', lang: 'ko', plug: 'C／F', police: '112', ambulance: '119', office: '駐韓國台北代表部', main: '+82-2-6329-6000', sos: ['+82-10-9080-2761'], navNote: 'Google 地圖在韓國的步行與開車導航可能不完整，建議另外安裝 Naver Map。' },
  TH: { name: '泰國', cur: 'THB', tz: 'Asia/Bangkok', lang: 'th', plug: 'A／B／C', police: '191', ambulance: '1669', office: '駐泰國台北經濟文化辦事處', main: '+66-2-119-3555', sos: ['+66-81-666-4006'] },
  VN: { name: '越南', cur: 'VND', tz: 'Asia/Ho_Chi_Minh', lang: 'vi', plug: 'A／C', police: '113', ambulance: '115', office: '駐越南台北經濟文化辦事處（河內，順化以北）', main: '+84-24-3833-5501', sos: ['+84-913-219-986'] },
  HK: { name: '香港', cur: 'HKD', tz: 'Asia/Hong_Kong', lang: 'zh-HK', plug: 'G', police: '999', ambulance: '999', office: '陸委會香港辦事處', sos: ['+852-6143-9012', '+852-9314-0130'] },
  MO: { name: '澳門', cur: 'MOP', tz: 'Asia/Macau', lang: 'zh-MO', plug: 'G', police: '999', ambulance: '999', office: '陸委會澳門辦事處', sos: ['+853-6687-2557'] },
  CN: { name: '中國', cur: 'CNY', tz: 'Asia/Shanghai', lang: 'zh-CN', plug: 'A／I', police: '110', ambulance: '120', office: '', sos: [], navNote: '中國境內通常無法使用 Google 地圖，請先準備高德或百度地圖。' },
  SG: { name: '新加坡', cur: 'SGD', tz: 'Asia/Singapore', lang: 'en', plug: 'G', police: '999', ambulance: '995', office: '駐新加坡台北代表處', main: '+65-6500-0100', sos: ['+65-9638-9436'] },
  MY: { name: '馬來西亞', cur: 'MYR', tz: 'Asia/Kuala_Lumpur', lang: 'ms', plug: 'G', police: '999', ambulance: '999', office: '駐馬來西亞臺北經濟文化辦事處', main: '+60-3-2161-4439', sos: ['+60-19-656-9912'] },
  PH: { name: '菲律賓', cur: 'PHP', tz: 'Asia/Manila', lang: 'en', plug: 'A／B／C', police: '911', ambulance: '911', office: '駐菲律賓台北經濟文化辦事處', main: '+63-2-8887-6688', sos: ['+63-917-819-4597'] },
  ID: { name: '印尼', cur: 'IDR', tz: 'Asia/Jakarta', lang: 'id', plug: 'C／F', police: '110', ambulance: '119', office: '駐印尼台北經濟貿易代表處', main: '+62-21-515-3939', sos: ['+62-811-984-676'] },
  US: { name: '美國', cur: 'USD', tz: 'America/New_York', lang: 'en', plug: 'A／B', police: '911', ambulance: '911', office: '駐美國臺北經濟文化代表處（華府）', main: '+1-202-895-1800', sos: ['+1-202-669-0180'] },
  CA: { name: '加拿大', cur: 'CAD', tz: 'America/Toronto', lang: 'en', plug: 'A／B', police: '911', ambulance: '911', office: '駐加拿大臺北經濟文化代表處（渥太華）', main: '+1-613-231-5080', sos: ['+1-613-762-6090'] },
  GB: { name: '英國', cur: 'GBP', tz: 'Europe/London', lang: 'en', plug: 'G', police: '999', ambulance: '999', office: '駐英國台北代表處', main: '+44-20-7881-2650', sos: ['+44-7768-938-765'] },
  FR: { name: '法國', cur: 'EUR', tz: 'Europe/Paris', lang: 'fr', plug: 'C／E', police: '17', ambulance: '15', office: '駐法國台北代表處', main: '+33-1-4439-8830', sos: ['+33-6-8007-4994'] },
  DE: { name: '德國', cur: 'EUR', tz: 'Europe/Berlin', lang: 'de', plug: 'C／F', police: '110', ambulance: '112', office: '駐德國臺北代表處', main: '+49-30-203610', sos: ['+49-171-389-8257'] },
  IT: { name: '義大利', cur: 'EUR', tz: 'Europe/Rome', lang: 'it', plug: 'C／F／L', police: '112', ambulance: '112', office: '駐義大利臺北代表處', main: '+39-06-9826-2800', sos: ['+39-366-806-6434'] },
  ES: { name: '西班牙', cur: 'EUR', tz: 'Europe/Madrid', lang: 'es', plug: 'C／F', police: '112', ambulance: '112', office: '駐西班牙臺北經濟文化辦事處', main: '+34-915-714-678', sos: ['+34-639-384-883'] },
  NL: { name: '荷蘭', cur: 'EUR', tz: 'Europe/Amsterdam', lang: 'nl', plug: 'C／F', police: '112', ambulance: '112', office: '駐荷蘭臺北代表處', main: '+31-70-250-3000', sos: ['+31-6-5494-8849'] },
  CH: { name: '瑞士', cur: 'CHF', tz: 'Europe/Zurich', lang: 'de', plug: 'C／J', police: '117', ambulance: '144', office: '駐瑞士臺北文化經濟代表團', main: '+41-31-382-2927', sos: ['+41-76-336-6979'] },
  AT: { name: '奧地利', cur: 'EUR', tz: 'Europe/Vienna', lang: 'de', plug: 'C／F', police: '133', ambulance: '144', office: '駐奧地利臺北經濟文化代表處', main: '+43-1-212-4720', sos: ['+43-664-345-0455'] },
  CZ: { name: '捷克', cur: 'CZK', tz: 'Europe/Prague', lang: 'cs', plug: 'C／E', police: '158', ambulance: '155', office: '駐捷克台北經濟文化辦事處', main: '+420-233-320-606', sos: ['+420-603-166-707'] },
  AU: { name: '澳洲', cur: 'AUD', tz: 'Australia/Sydney', lang: 'en', plug: 'I', police: '000', ambulance: '000', office: '駐澳大利亞台北經濟文化代表處', main: '+61-2-6120-2000', sos: ['+61-412-967-539'] },
  NZ: { name: '紐西蘭', cur: 'NZD', tz: 'Pacific/Auckland', lang: 'en', plug: 'I', police: '111', ambulance: '111', office: '駐紐西蘭台北經濟文化代表處', main: '+64-4-473-6474', sos: ['+64-27-449-5300'] },
  TR: { name: '土耳其', cur: 'TRY', tz: 'Europe/Istanbul', lang: 'tr', plug: 'C／F', police: '112', ambulance: '112', office: '駐安卡拉台北經濟文化代表團', main: '+90-312-436-7255', sos: ['+90-532-322-7162'] },
  XX: { name: '其他國家', cur: 'USD', tz: 'UTC', lang: 'en', plug: '', police: '', ambulance: '', office: '', sos: [] },
};

const CUR_NAMES = { TWD: '台幣', JPY: '日圓', KRW: '韓元', THB: '泰銖', VND: '越南盾', HKD: '港幣', MOP: '澳門幣', CNY: '人民幣', SGD: '新加坡幣', MYR: '馬來幣', PHP: '菲律賓披索', IDR: '印尼盾', USD: '美元', CAD: '加幣', GBP: '英鎊', EUR: '歐元', CHF: '瑞士法郎', CZK: '捷克克朗', AUD: '澳幣', NZD: '紐幣', TRY: '土耳其里拉' };

const BOOKING_TYPES = {
  flight: { name: '機票', lead: 150, stay: 120 },
  hotel: { name: '住宿', lead: 0, stay: 20 },
  train: { name: '車票', lead: 20, stay: 60 },
  ticket: { name: '門票', lead: 10, stay: 120 },
  food: { name: '餐廳', lead: 0, stay: 75 },
  other: { name: '其他', lead: 0, stay: 60 },
};

const EXPENSE_CATS = ['餐飲', '交通', '住宿', '門票', '購物', '其他'];

const MODES = { walk: '步行', transit: '大眾運輸', subway: '地鐵', bus: '公車', train: '火車', taxi: '計程車', bike: '單車', drive: '開車' };
const ROAD_OF = { walk: 'walk', bike: 'bike', drive: 'drive', taxi: 'drive' };   // 可以查實際道路的交通工具

const WANTS = { must: '必去', want: '想去', backup: '備案' };
const SLOTS = { am: ['早上', 0, 720], pm: ['下午', 720, 1080], eve: ['晚上', 1020, 1440] };

// 用餐時間（分鐘）：在這兩段各留 60 分鐘
const MEALS = [{ name: '午餐', from: 690, to: 810 }, { name: '晚餐', from: 1050, to: 1170 }], MEAL_MIN = 60;
const FOOD_RE = /餐廳|餐館|餐酒|食堂|拉麵|拉面|ラーメン|壽司|寿司|鮨|燒肉|焼肉|烤肉|火鍋|居酒屋|牛排|丼|烏龍麵|うどん|蕎麥麵|天婦羅|天ぷら|豬排|とんかつ|小吃|麵店|定食|鰻|夜市|美食街|美食廣場|レストラン|식당|\b(?:restaurant|ramen|sushi|izakaya|bistro|steakhouse|diner|brasserie|trattoria|pizzeria)\b/i;

const LINE_COLORS = ['#C93A26', '#0074B8', '#00813F', '#8445A0', '#B35F00', '#007D8A', '#AD3B72'];

const WX = [[0, '晴'], [2, '晴時多雲'], [3, '陰'], [48, '有霧'], [57, '毛毛雨'], [67, '下雨'], [77, '下雪'], [82, '陣雨'], [86, '陣雪'], [99, '雷雨']];
const wxText = code => (WX.find(([max]) => code <= max) || [0, ''])[1];
