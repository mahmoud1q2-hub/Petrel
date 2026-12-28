# Petrel – Smart CMMS

موقع إدارة الأصول والصيانة على تصميم Petrel (Figma) وقاعدة بيانات `smart_cmms`.

- **Backend:** Node.js + Express + MySQL (`mysql2`)
- **Frontend:** React (Vite) بنفس ألوان وتخطيط التصميم (شاشة المدير + شاشة الفني)
- **الفيتشر الإضافية:** رفع ملف Excel/CSV فيه كل الآلات مرة واحدة

## التشغيل

المطلوب: Node.js 18+ و MySQL 8.0.16+.

```bash
# 1) السيرفر
cd server
cp .env.example .env        # عدّل بيانات MySQL و JWT_SECRET
npm install
npm run db:init             # ينشئ قاعدة smart_cmms (40 جدول) من db/schema.sql
npm run db:seed             # بيانات تجريبية أساسية (اختياري)
npm run db:demo             # بيانات واقعية للداشبورد: 14 آلة، تنبيهات، قطع غيار، صيانة وقائية (اختياري)
npm run dev                 # http://localhost:4000

# 2) الواجهة (في terminal تاني)
cd client
npm install
npm run dev                 # http://localhost:5173
```

حسابات التجربة بعد `db:seed`:

| المستخدم | كلمة السر | الشاشة |
|---|---|---|
| `manager` | `Manager@123` | Overview للمدير |
| `sam` | `Tech@123` | My work للفني |

غيّر كلمات السر قبل أي استخدام حقيقي.

## استيراد كل الآلات من ملف (من الداشبورد أو من Assets)

على داشبورد المدير فيه كارت **Add every machine in one go**: اسحب ملف Excel/CSV عليه أو دوس لاختيار الملف، وهتشوف المعاينة قبل الحفظ. نفس الخاصية موجودة كمان في زر **Import assets** وفي صفحة Assets.

1. من صفحة **Assets** اضغط **Import assets** (للمدير فقط).
2. نزّل **Download template** لو محتاج الشكل الجاهز، أو استخدم `sample-assets-import.xlsx` (32 آلة للتجربة).
3. ارفع الملف (`.xlsx` أو `.xls` أو `.csv`، حتى 10 MB و5000 صف).
4. هتشوف معاينة: كل صف عليه (New / Update / Skip / Error) مع سبب الخطأ. **مفيش حاجة بتتحفظ في المرحلة دي.**
5. اضغط **Import** والصفوف السليمة بتتحفظ كلها في transaction واحدة. لو حصل خطأ، مفيش حاجة بتتحفظ.

الأعمدة (الاسم فقط مطلوب، والعناوين مش حساسة لحالة الحروف): `name, category, family, qr_code, status, install_date, location, operational_hours, manufacturer, model, serial_number`

- `status`: `operational` / `under_maintenance` / `out_of_service` / `decommissioned`
- `family`: لو الاسم مش موجود في `asset_family` بيتعمل تلقائيًا (ممكن تقفل الخيار ده).
- `qr_code` موجود قبل كده: تتخطى الصف أو تحدّث الآلة (حسب اختيارك).
- التاريخ: `YYYY-MM-DD` أو `DD/MM/YYYY` أو تاريخ Excel عادي.

الكود: `server/src/utils/assetImporter.js` و`server/src/routes/assets.js` (`/api/assets/import/*`) و`client/src/components/ImportAssetsDialog.jsx`.

## الصفحات

| الصفحة | المدير | الفني |
|---|---|---|
| Overview / My work | ✔ | ✔ |
| Assets (بحث، إضافة، تعديل، استيراد) | ✔ | عرض فقط |
| Work orders | إنشاء وتعيين وتغيير الحالة | تغيير حالة شغله |
| AI predictions | عرض + Approve/Reject | عرض |
| Team, Reports (CSV) | ✔ | – |
| History | – | ✔ |

## ملاحظات

- أمر الشغل (`work_order`) في الـ schema لازم له مصدر واحد بالضبط، فأي أمر بيتعمل من الواجهة بيتسجّل معاه `maintenance_issue` تلقائيًا.
- شاشات التصميم المرفوعة كانت اتنين فقط (Overview و My work). باقي الصفحات اتبنت بنفس الـ tokens (الألوان، الخط Poppins، الكروت، الجداول).

## أكتر من مصنع (Plants)

كل مصنع له بياناته: الآلات، الأشخاص، قطع الغيار. أي شخص بيشوف مصنعه بس، ومفيش حد يشوف أو يعدّل بيانات مصنع تاني.

- **حساب Platform administrator**: أدمن من غير مصنع محدد، بيشوف كل المصانع ويبدّل بينهم من القائمة الجانبية، وعنده صفحة **Plants** لإضافة مصنع جديد.
- **كل المستخدمين التانيين** (أدمن مصنع، مدير، فني) مربوطين بمصنع واحد.
- QR code بيتكرر بين المصانع ممنوع (الكود بيتطبع على الآلة نفسها).

الخطوات:
1. اعمل Platform administrator: `npm run create-admin -- owner "Admin@12345" "Owner Name" owner@company.com`
2. ادخل بيه، افتح **Plants** وضيف المصنع الجديد، وبعدين اختاره من القائمة الجانبية.
3. من **Team** ضيف مدير المصنع، وهو يضيف فنيينه.

لو عندك داتا بيز قديمة: `npm run db:migrate` (الـ bat بيعملها أوتوماتيك) بينقل كل البيانات الحالية لمصنع اسمه **North Plant**. خد نسخة احتياطية قبلها: `mysqldump -u root -p smart_cmms > backup.sql`

## الذكاء الاصطناعي (AI)

خدمة التنبؤ (Python) موجودة في مجلد `ml-service/` وبتشتغل لوحدها على `127.0.0.1:8000`. سيرفر Petrel (Node) هو الوحيد اللي بيكلمها، ومفيش حد بيدخل عليها من برّه الجهاز. الموديلات التلاتة:

| الموديل | بيتوقع إيه | عدد المدخلات |
|---|---|---|
| Engine | احتمال العطل خلال 30 دورة (بيانات NASA C-MAPSS) | 24 |
| Pump | مرحلة العطل من 0 لـ 4 | 26 |
| Compressor | كشف الشذوذ (Anomaly) | 15 |

**التشغيل:** `run-petrel.bat` بيجهّز الخدمة أول مرة (محتاج Python 3.12 أو 3.13 وإنترنت) ويشغّلها في نافذة **Petrel AI**. لو Python مش موجود، الموقع بيشتغل عادي وصفحة AI predictions بتظهر "Offline".

**الاستخدام:**
1. من **Assets** افتح آلة واختار **AI model** (أو اكتب عمود `ai_model` في ملف الاستيراد: `engine` أو `pump` أو `compressor`). اختار الموديل بس لو حساسات الآلة تطابق بيانات تدريبه.
2. من **AI predictions** اضغط **Run prediction**، واختار القراءات من: لصق JSON، أو رفع CSV/JSON، أو آخر قراءات الحساسات (لازم `sensor_type` يكون بنفس اسم مدخل الموديل مثل `Vibration_X`).
3. **Run AI scan** (في Overview أو AI predictions) بيقيّم كل الآلات اللي ليها موديل وقراءات حساسات كاملة وحديثة (أقل من 24 ساعة).
4. لو النتيجة تنبيه، بتظهر **Recommendation** للمراجعة. لما المدير يعمل **Approve** بيتعمل **Work order** تلقائي (مصدره الـ recommendation). مفيش أمر شغل بيتعمل من غير موافقة شخص.

**قواعد مهمة:**
- النتايج استشارية. مفيش حاجة بتتحكم في المعدات.
- القيم الناقصة مش بتتحوّل لأصفار أبدًا، والطلب بيترفض ويوريك الأسماء الناقصة.
- كل نتيجة متسجلة في جدول `ai_inference` (المدخلات والمخرجات الأصلية ونسخة الموديل ووقت الاستلام UTC).
- Pump و Compressor بيطلعوا درجة خطورة مش احتمال عطل، فمش بتتسجل في `failure_prediction`. بس Engine هو اللي بيطلع احتمال.
- حدود التنبيه (Engine من 0.5 وCritical من 0.8، Pump من المرحلة 2، Compressor لما `anomaly_score` ≤ 0) في `server/src/ai/policy.js`، وهي سياسات مراجعة محلية محتاجة تأكيد من الموقع.
- زرار **Fill test values** قيمه تجريبية لتجربة الاتصال بس ومش بتتحفظ.

لو عندك داتا بيز قديمة: `npm run db:migrate-ai` (الـ bat بيعملها أوتوماتيك). عنوان الخدمة من `ML_URL` في `server/.env` (الافتراضي `http://127.0.0.1:8000`).

## المتابعة اللحظية (Live monitoring)

النظام بيتابع حالة الآلات باستمرار من غير ما حد يدوس على حاجة:

1. **الحساسات تبعت قراءات** لـ `POST /api/ingest/readings` بمفتاح API (من صفحة **Monitoring ← Connect devices**، المفتاح بيظهر مرة واحدة ومبيتخزنش غير الـ hash، وكل مفتاح لمصنع واحد).
2. **كل قراءة بتتفحص فورًا** قصاد حدود الحساس (`sensor_threshold`): تنبيه Warning أو Critical بيفتح مرة واحدة (مش مع كل قراءة)، ويتقفل لوحده لما القيمة ترجع طبيعي.
3. **الـ AI بيقيّم الآلة تاني** لما قراءاتها تتغير: بعد ثانيتين من وصول القراءات، وكمان كل 60 ثانية (`AI_MONITOR_INTERVAL_SEC`). مفيش إعادة تقييم لو القراءات ما اتغيرتش. لو الخدمة وقفت، المراقبة بتكمل وتحاول تاني.
4. **الشاشات بتتحدّث لايف** (Server-Sent Events): Overview وMonitoring وMy work من غير Refresh. لو الاتصال قطع بتظهر "Reconnecting…" وبيرجع لوحده.

**صفحة Monitoring:** حالة كل آلة (Normal / Warning / Critical / No data)، آخر قراءة، التنبيهات المفتوحة، نتيجة الـ AI، وأحدث القراءات. الآلة اللي بطّلت تبعت قراءات بتظهر **No data** بعد 10 دقايق (`LIVE_NO_DATA_MIN`).

**تجربة من غير أجهزة:** شغّل `simulate-petrel.bat` (أو `npm run simulate` جوه `server`). بيبعت قراءات كل 5 ثواني زي ما الـ gateway بيعمل، وأحيانًا بيرفع قيمة فوق الحد فتشوف تنبيه بيفتح ويتقفل. القراءات بتروح لنفس الـ API بمفتاح اسمه Simulator (ممكن تلغيه من Connect devices).

**ملاحظات:**
- الـ AI بيقيّم بس الآلات اللي ليها AI model، وقراءاتها كاملة (كل مدخلات الموديل) وأحدث من 15 دقيقة (`AI_LIVE_MAX_AGE_MIN`). اسم نوع الحساس لازم يطابق اسم مدخل الموديل.
- لإيقاف المراقبة التلقائية: `AI_MONITOR=off` في `server/.env`.
- جدول `sensor_reading` بيكبر مع الوقت، فخطّط لتنظيفه أو أرشفته لو القراءات كتير (التنبيهات القديمة مرتبطة بقراءاتها).
- لو الداتا بيز قديمة: `npm run db:migrate-live` (الـ bat بيعملها أوتوماتيك).
