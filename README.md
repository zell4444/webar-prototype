# אב-טיפוס WebAR – מבחן מנוע B (Babylon.js) – 19/12/2026

## קבצים
- `index.html` + `app.js` – העמוד המוכן להעלאה (אתר סטטי, HTTPS חובה ל-WebXR).
- `src/main.js` – קוד המקור. `build.sh` – בנייה מחדש עם esbuild.
- גרסאות: @babylonjs/core, loaders, serializers 9.40.0; 3d-tiles-renderer 0.5.5.

## שימוש
1. מעלים את index.html ו-app.js לכל שרת HTTPS (GitHub Pages, שרת ארגוני).
2. פותחים ב-Chrome ל-Android (ARCore), מדביקים כתובת `.../3DTilesServer/tileset.json` של השכבה, "טעינה".
3. "כניסה ל-AR" → כיוון לרצפה → "הצבה כאן" → קנה מידה 1:1 / 1:20 / 1:100 / 1:500.
4. "העתקת דו"ח" מוציא FPS ממוצע ו-P5, זמן אריח ראשון, מספר splats ומשך סשן.

## Splat בודד (נוסף 19/12/2026)
- קובץ מהמחשב: PLY, SPLAT, SPZ, SOG (בורר קבצים).
- קישור SuperSplat (superspl.at/scene/<id>): היישום מאתר את קבצי הסצנה ב-CDN של SuperSplat (d28zzqy0iyovbz.cloudfront.net/<id>/v<n>/lod-meta.json או meta.json) ומזרים SOG עם LOD. עובד לסצנות שפורסמו (Published). סצנה פרטית: להוריד ולטעון כקובץ.
- splat בודד אינו מעוגן גאוגרפית: מרוכז על הרצפה וממוקם ידנית ב-AR.

## SOG מהמחשב
- קובץ `.sog` אחד: דרך "בחירת קובץ".
- תיקייה עם `meta.json` וקבצי webp: דרך "תיקיית SOG". היישום אורז אותה בזיכרון ל-.sog.
- תיקיית LOD עם `lod-meta.json`: דרך "תיקיית SOG". הזרמה לפי מרחק, ולכן מתאימה לטלפון.
- המרה מ-PLY (SplatTransform, Node.js):
  - `npx @playcanvas/splat-transform scene.ply scene.sog`
  - LOD: `npx @playcanvas/splat-transform scene.ply -d 25% half.ply` ואז `npx @playcanvas/splat-transform scene.ply -l 0 half.ply -l 1 lod/lod-meta.json`

## iPhone
- "AR עם מעקב (8th Wall)": SLAM של 8th Wall Engine binary 1.0.0 (נטען מ-jsDelivr רק בלחיצה). © Niantic Spatial, Inc., ברישיון XR Engine License Agreement: https://github.com/8thwall/engine/blob/main/LICENSE . אושר לשימוש בפיילוט בלבד (19/12/2026). לפני מערכת ייצור נדרשת בדיקה משפטית.
- "AR קליל": מצלמה + חיישני תנועה, בלי מעקב מיקום.

## מה נבדק (19/12/2026, דפדפן מחשב, Intel Iris Xe)
- שכבות splat של ArcGIS Online מוגשות כ-3D Tiles 1.1 עם KHR_gaussian_splatting + KHR_gaussian_splatting_compression_spz_2 (+ ESRI_crs).
- Babylon.js 9.40 מפענח את האריחים ישירות (GaussianSplattingMesh), ו-3DTilesRendererJS מזרים אותם עם LOD. נבדק על שכבת Mantes-la-Jolie הציבורית של ESRI: ~206 אלף splats, 57 אריחים גלויים, אריח ראשון אחרי 4.5 שנ', בלי שגיאות.
- three.js 0.187 תומך ב-KHR_gaussian_splatting רק עם WebGPURenderer ובלי SPZ; Spark 2.4 לא קורא את ההרחבה. PlayCanvas 2.25 מכיר את KHR_gaussian_splatting, לא נבדק.

## לא נבדק עדיין
- סשן AR אמיתי בטלפון Android (דורש כתובת HTTPS).
- FPS בטלפון; זמן טעינה ברשת סלולרית.
- שכבת חוקוק (אין כתובת).
- עיגון בשתי נקודות RTK – לא מומש באב-טיפוס הזה (שלב 2 בהצעה).
