<div dir="rtl">

# MonInvoice

אפליקציה קטנה שמעלה חשבוניות לתיקייה קבועה ב-OneDrive:

`ניהול/הנהלת חשבונות/חשבוניות לטיפול/`

האפליקציה רק מעלה קבצים. היא לא קוראת חשבוניות, ולא מוחקת, מזיזה או דורסת דבר ב-OneDrive. אם כבר קיים קובץ באותו שם, הקובץ החדש מקבל שם אחר.

## א. רישום האפליקציה ב-Azure

נכנסים ל-[portal.azure.com](https://portal.azure.com) עם חשבון מנהל.

1. פותחים **Microsoft Entra ID › App registrations › New registration**.
2. ממלאים:
   - **Name:** ‏MonInvoice
   - **Supported account types:** הארגון הזה בלבד (Single tenant).
   - **Redirect URI:** בוחרים בפלטפורמה **Single-page application (SPA)** ומזינים `https://vanishlaw.github.io/moninvoice/`
3. לוחצים **Register**. אחר כך, תחת **Authentication**, מוסיפים לאותה פלטפורמת SPA כתובת שנייה לבדיקות מקומיות: `http://localhost:5173/`
4. מעתיקים מהמסך **Overview** לקובץ `config.ts`:
   - **Application (client) ID** אל `clientId`
   - **Directory (tenant) ID** אל `tenantId`
5. תחת **API permissions › Add a permission › Microsoft Graph › Delegated permissions** מסמנים `User.Read` ו-`Files.ReadWrite`, ולוחצים **Grant admin consent**.
6. **לא יוצרים Client secret.** האפליקציה לא צריכה סוד, ואסור לשמור סוד במאגר ציבורי.

חשוב: הכתובות צריכות להיות זהות לגמרי, כולל הלוכסן בסוף, והפלטפורמה חייבת להיות SPA ולא Web.

## ב. פרסום ב-GitHub Pages

1. יוצרים ב-GitHub מאגר חדש, **ציבורי** וריק, בשם `moninvoice`.
2. במאגר, תחת **Settings › Pages › Build and deployment › Source**, בוחרים **GitHub Actions**.
3. דוחפים את הקוד:

<div dir="ltr">

```
git remote add origin https://github.com/vanishlaw/moninvoice.git
git push -u origin main
```

</div>

4. בלשונית **Actions** ממתינים לסימון ירוק. האתר עולה בכתובת <https://vanishlaw.github.io/moninvoice/>. מכאן כל דחיפה ל-`main` מפרסמת גרסה חדשה. אם הריצה הראשונה נכשלה כי Pages עוד לא היה מופעל, מפעילים אותו (סעיף 2) ולוחצים **Re-run all jobs**.

הקובץ `config.ts` גלוי לכולם, כולל כתובות המשתמשים המורשים. אלה אינם סודות, והכניסה עצמה מוגנת על ידי Microsoft.

## ג. התקנה באנדרואיד

1. פותחים את הכתובת ב-Chrome.
2. לוחצים **⋮ › התקנת אפליקציה** (או **הוספה למסך הבית › התקנה**). קיצור דרך רגיל לא מספיק: רק אפליקציה מותקנת מופיעה בתפריט השיתוף.
3. פותחים את MonInvoice מהמסך הראשי ונכנסים פעם אחת. כשמופיעה השאלה **Stay signed in?** (להישאר מחובר?) עונים **כן**. בלי זה החיבור נשכח כש-Chrome נסגר.
4. בודקים: פותחים PDF ב-WhatsApp, לוחצים על שיתוף ובוחרים MonInvoice. האפליקציה יכולה להופיע רק כמה דקות אחרי ההתקנה.

## ד. התקנה במחשב

פותחים את אותה כתובת ב-Chrome ונכנסים. אפשר להשתמש ישר בדפדפן, או ללחוץ על סמל ההתקנה בשורת הכתובת.

## שימוש

- **Snap invoice:** מצלמים עמוד, מוסיפים עמודים ב-Add page, ולוחצים Save. כל העמודים נשמרים כ-PDF אחד.
- **Snap several:** (בטלפון) צילום רצוף. כל תמונה נשמרת כחשבונית נפרדת, בקובץ PDF משלה. מצלמים אחת אחרי השנייה ולוחצים Done בסוף, ואז הכול עולה. לחיצה על תמונה קטנה מוחקת אותה לפני ההעלאה. בפעם הראשונה Chrome מבקש הרשאה למצלמה.
- **Choose file:** בוחרים קובץ PDF או תמונה, אחד או יותר. במחשב אפשר גם לגרור לחלון.
- **שיתוף מאפליקציה אחרת:** הקובץ עולה לבד אחרי 5 שניות. לחיצה על Add details עוצרת את הספירה.
- **Add details:** כפתור לא חובה שפותח שדה טקסט, למשל לשם הספק. הטקסט נוסף לשם הקובץ. בצילום רצוף הוא חל על התמונה האחרונה שצולמה.
- **בלי אינטרנט:** הקבצים נשמרים במכשיר ועולים כשהחיבור חוזר והאפליקציה פתוחה. קבצים ממתינים קיימים רק במכשיר, ולכן אין למחוק את האפליקציה או את נתוני האתר לפני שהרשימה מראה ✓.
- **כניסה מחדש:** Microsoft מגבילה כניסה של אפליקציות דפדפן ל-24 שעות. לכן, בערך פעם ביום, האפליקציה עוברת לרגע דרך מסך הכניסה וחוזרת. בדרך כלל אין צורך להקליד דבר.

## הגדרות

כל ההגדרות נמצאות ב-`config.ts`.

- **הוספת משתמש:** מוסיפים את כתובתו ל-`allowedUsers`. הקבצים שלו יעלו ל-OneDrive **שלו**, לא של ניב.
- **מעבר לדומיין כמו `invoices.vanishlaw.com`:**
  1. משנים את `basePath` ל-`'/'`.
  2. מגדירים את הדומיין תחת **Settings › Pages › Custom domain**, ואצל ספק ה-DNS מוסיפים רשומת CNAME אל `vanishlaw.github.io`.
  3. מוסיפים את הכתובת `https://invoices.vanishlaw.com/` לרשימת ה-SPA ב-Azure.
  4. מתקינים את האפליקציה מחדש מהכתובת החדשה, אחרי שכל הקבצים הממתינים עלו.
- **`uploadSessionHost`:** העלאה בחלקים של קבצים מעל 4MB. העלאה כזו נשלחת לשרת SharePoint של הארגון ולא ל-`graph.microsoft.com`, ולכן היא כבויה כל עוד השדה ריק. במצב הזה גם קובץ גדול נשלח ל-Graph בבקשה אחת, עד 250MB.

## פיתוח

<div dir="ltr">

```
npm install
npm run dev        # http://localhost:5173/
npm test           # unit tests
npm run test:e2e   # builds, then drives real Chrome against a simulated Microsoft
```

</div>

הסימולציה לא מחליפה בדיקה מול Microsoft האמיתית. תפריט השיתוף ומצב לא מקוון פועלים רק בגרסה הבנויה, לא ב-`npm run dev`.

</div>
