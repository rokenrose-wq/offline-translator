// 常用句庫（監所輔導外籍收容人用）。句子刻意寫得短而直接，機器翻譯比較不易出錯。
// 「＿＿」是要現場填的空格（例如名字、分鐘數），點選時會先請你填入。
export const DEFAULT_PHRASES = [
  { cat: '一、開場與說明', items: [
    '你好，我是這裡的輔導員。',
    '我的名字是＿＿。',
    '我今天來，是想了解你最近過得好不好。',
    '我們會用手機翻譯來溝通，翻譯可能會有錯誤。',
    '如果你聽不懂，請告訴我，我會換個方式說。',
    '請一次說一兩句話，說慢一點。',
    '這次談話大約＿＿分鐘。',
  ] },
  { cat: '二、保密原則與例外', items: [
    '你說的話，我會保密。',
    '但是如果你有傷害自己或傷害別人的危險，我必須通報。',
    '你可以選擇不回答你不想回答的問題。',
  ] },
  { cat: '三、情緒與生活適應', items: [
    '你最近睡得好嗎？',
    '你最近吃得下飯嗎？',
    '你最近心情怎麼樣？',
    '你在這裡有沒有被欺負？',
    '你和同房的人相處得好嗎？',
    '你有什麼擔心的事情嗎？',
  ] },
  { cat: '四、自傷風險評估（重要）', important: true, items: [
    '你最近有想過傷害自己嗎？',
    '你最近有想過結束自己的生命嗎？',
    '你有沒有計畫要怎麼做？',
    '你以前有傷害過自己嗎？',
    '謝謝你願意告訴我，我們會一起想辦法幫你。',
  ] },
  { cat: '五、身體健康', items: [
    '你身體有哪裡不舒服嗎？',
    '你需要看醫生嗎？',
    '你有在吃藥嗎？是什麼藥？',
  ] },
  { cat: '六、家人與聯絡', items: [
    '你的家人知道你在這裡嗎？',
    '你想聯絡家人嗎？',
    '你可以寫信給家人。',
    '你可以要求聯絡你們國家的駐台辦事處。',
  ] },
  { cat: '七、宗教與飲食', items: [
    '你有宗教信仰嗎？',
    '你有不能吃的食物嗎？',
  ] },
  { cat: '八、法律程序（只轉介，不給法律意見）', items: [
    '法律的問題，請詢問你的律師。',
    '你有律師嗎？',
    '如果需要，你可以申請法律扶助。',
  ] },
  { cat: '九、結束', items: [
    '今天就談到這裡，謝謝你。',
    '你還有什麼想問我的嗎？',
    '如果你需要幫忙，可以請管理人員找我。',
    '我下次會再來看你。',
  ] },
];
// 建議先請真人通譯確認譯文的句子（自傷評估、通報例外、權利告知）
export const NEEDS_REVIEW = new Set([
  '但是如果你有傷害自己或傷害別人的危險，我必須通報。',
  '你最近有想過傷害自己嗎？',
  '你最近有想過結束自己的生命嗎？',
  '你有沒有計畫要怎麼做？',
  '你以前有傷害過自己嗎？',
  '你可以要求聯絡你們國家的駐台辦事處。',
  '如果需要，你可以申請法律扶助。',
]);

// 已校正的譯文：常用句的機器翻譯跟 Google 翻譯比對後（2026-12-31），意思有落差或錯誤的，改用 Google 翻譯的譯文。
// 這些還沒經過真人通譯確認；在 App 裡用「✎ 修改譯文」存的通譯譯文會優先使用。
export const CORRECTED = {
 "en": {
  "我今天來，是想了解你最近過得好不好。": "I am here today to see how you have been doing lately.",
  "請一次說一兩句話，說慢一點。": "Please speak one or two sentences at a time, and try to speak slowly.",
  "但是如果你有傷害自己或傷害別人的危險，我必須通報。": "However, if there is a risk that you might harm yourself or others, I am required to report it.",
  "你最近吃得下飯嗎？": "Have you been able to eat well lately?",
  "你在這裡有沒有被欺負？": "Have you been bullied here?",
  "你有沒有計畫要怎麼做？": "Do you have a plan for how you might do it?",
  "謝謝你願意告訴我，我們會一起想辦法幫你。": "Thank you for sharing this with me; we will work together to find ways to help you.",
  "你身體有哪裡不舒服嗎？": "Are you experiencing any physical discomfort?",
  "你可以要求聯絡你們國家的駐台辦事處。": "You can request to contact the representative office of your home country in Taiwan.",
  "今天就談到這裡，謝謝你。": "That is all for today; thank you."
 },
 "th": {
  "你好，我是這裡的輔導員。": "สวัสดีค่ะ ดิฉันคือที่ปรึกษาของคุณค่ะ",
  "請一次說一兩句話，說慢一點。": "โปรดพูดทีละหนึ่งหรือสองประโยค และพูดช้าๆ นะคะ",
  "你說的話，我會保密。": "ดิฉันจะเก็บรักษาข้อมูลของคุณเป็นความลับ",
  "你最近吃得下飯嗎？": "ช่วงนี้คุณทานอาหารดีไหมคะ?",
  "你在這裡有沒有被欺負？": "คุณถูกรังแกที่นี่ไหมคะ?",
  "你和同房的人相處得好嗎？": "คุณเข้ากันได้ดีกับเพื่อนร่วมห้องไหมคะ?",
  "你有什麼擔心的事情嗎？": "คุณกังวลเรื่องอะไรอยู่บ้างไหมคะ?",
  "你有沒有計畫要怎麼做？": "คุณมีแผนการว่าจะทำอย่างไร?",
  "謝謝你願意告訴我，我們會一起想辦法幫你。": "ขอบคุณที่บอกค่ะ เราจะร่วมมือกันเพื่อช่วยเหลือคุณ",
  "你可以要求聯絡你們國家的駐台辦事處。": "คุณสามารถขอติดต่อสำนักงานตัวแทนประเทศของคุณในไต้หวันได้",
  "你有不能吃的食物嗎？": "มีอาหารอะไรบ้างที่คุณทานไม่ได้?",
  "法律的問題，請詢問你的律師。": "สำหรับคำถามทางกฎหมาย โปรดปรึกษาทนายความของคุณ",
  "如果你需要幫忙，可以請管理人員找我。": "หากคุณต้องการความช่วยเหลือโปรดขอให้ผู้ดูแลระบบติดต่อฉัน"
 },
 "id": {
  "你說的話，我會保密。": "Saya akan menjaga kerahasiaan kata-kata Anda.",
  "但是如果你有傷害自己或傷害別人的危險，我必須通報。": "Namun, jika Anda berisiko membahayakan diri sendiri atau orang lain, saya harus melaporkannya.",
  "你最近吃得下飯嗎？": "Apakah Anda makan dengan baik akhir-akhir ini?",
  "你在這裡有沒有被欺負？": "Apakah Anda pernah diintimidasi di sini?",
  "你有沒有計畫要怎麼做？": "Apakah Anda punya rencana tentang bagaimana melakukannya?",
  "你身體有哪裡不舒服嗎？": "Apakah Anda merasa tidak enak badan?",
  "你可以要求聯絡你們國家的駐台辦事處。": "Anda dapat meminta untuk menghubungi kantor perwakilan negara Anda di Taiwan.",
  "你有不能吃的食物嗎？": "Apakah ada makanan yang tidak dapat Anda makan?",
  "今天就談到這裡，謝謝你。": "Itu saja untuk hari ini, terima kasih."
 },
 "vi": {
  "你好，我是這裡的輔導員。": "Chào bạn, tôi là chuyên viên tư vấn của bạn.",
  "我今天來，是想了解你最近過得好不好。": "Hôm nay tôi đến để hỏi thăm tình hình của bạn dạo gần đây.",
  "你最近吃得下飯嗎？": "Dạo này bạn ăn uống tốt không?",
  "你在這裡有沒有被欺負？": "Bạn có bị bắt nạt ở đây không?",
  "你有沒有計畫要怎麼做？": "Bạn có kế hoạch gì để làm điều đó không?",
  "你身體有哪裡不舒服嗎？": "Bạn có cảm thấy không khỏe ở bất cứ đâu không?",
  "你可以要求聯絡你們國家的駐台辦事處。": "Bạn có thể yêu cầu liên lạc với văn phòng đại diện của quốc gia bạn tại Đài Loan.",
  "你有不能吃的食物嗎？": "Có loại thực phẩm nào bạn không ăn được không?",
  "今天就談到這裡，謝謝你。": "Đó là tất cả cho hôm nay, cảm ơn bạn."
 },
 "tl": {
  "我今天來，是想了解你最近過得好不好。": "Nandito ako ngayon para kumustahin ang iyong kalagayan nitong mga nakaraang araw.",
  "我們會用手機翻譯來溝通，翻譯可能會有錯誤。": "Makikipag-ugnayan tayo gamit ang isang mobile translation service, ngunit maaaring may mga pagkakamali.",
  "如果你聽不懂，請告訴我，我會換個方式說。": "Kung hindi mo maintindihan, pakisabihan ako, at susubukan kong ipaliwanag ito sa ibang paraan.",
  "請一次說一兩句話，說慢一點。": "Mangyaring magsalita lamang ng isa o dalawang pangungusap sa bawat pagkakataon, at magsalita nang dahan-dahan.",
  "你說的話，我會保密。": "Pananatilihin kong kumpidensyal ang iyong mga salita.",
  "但是如果你有傷害自己或傷害別人的危險，我必須通報。": "Gayunpaman, kung nasa panganib kang saktan ang iyong sarili o ang iba, dapat ko itong iulat.",
  "你可以選擇不回答你不想回答的問題。": "Maaari mong piliing huwag sagutin ang mga tanong na ayaw mong sagutin.",
  "你最近吃得下飯嗎？": "Nakakain ka ba nang maayos nitong mga nakaraang araw?",
  "你在這裡有沒有被欺負？": "Na-bully ka ba rito?",
  "你和同房的人相處得好嗎？": "Maganda ba ang pakikitungo mo sa iyong kasama sa bahay?",
  "你最近有想過結束自己的生命嗎？": "Naisip mo na ba ang pagkitil ng buhay kamakailan lang?",
  "你有沒有計畫要怎麼做？": "May plano ka ba kung paano ito gagawin?",
  "你以前有傷害過自己嗎？": "Nasaktan mo na ba ang iyong sarili dati?",
  "謝謝你願意告訴我，我們會一起想辦法幫你。": "Salamat sa pagsasabi sa akin. Magtutulungan tayo para tulungan ka.",
  "你有在吃藥嗎？是什麼藥？": "May iniinom ka bang gamot? Anong uri?",
  "你可以寫信給家人。": "Maaari kang sumulat sa iyong pamilya.",
  "你可以要求聯絡你們國家的駐台辦事處。": "Maaari kang humiling na makipag-ugnayan sa tanggapan ng kinatawan ng iyong bansa sa Taiwan.",
  "你有不能吃的食物嗎？": "May mga pagkaing hindi mo maaaring kainin?",
  "今天就談到這裡，謝謝你。": "Iyan lang ang para sa ngayon, salamat.",
  "如果你需要幫忙，可以請管理人員找我。": "Kung kailangan mo ng tulong, mangyaring hilingin sa mga administrador na makipag-ugnayan sa akin."
 }
};
