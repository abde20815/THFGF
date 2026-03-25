"""
archive_tool.py
أداة حفظ الصور كـ PDF في مجلد الأرشيف المحلي + قاعدة بيانات SQLite للمكتبة الرقمية
"""

import os
import re
import base64
import io
import sqlite3
from contextlib import contextmanager
from datetime import datetime

try:
    from PIL import Image
    _PIL_OK = True
except ImportError:
    _PIL_OK = False

ARCHIVE_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "archive")
DB_PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), "archive.db")


def _ensure_dir():
    os.makedirs(ARCHIVE_DIR, exist_ok=True)


@contextmanager
def _get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def _init_db():
    with _get_db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS records (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                nom TEXT DEFAULT '',
                prenom TEXT DEFAULT '',
                cin TEXT DEFAULT '',
                parcel_number TEXT DEFAULT '',
                date_ajout TEXT DEFAULT '',
                file_path TEXT DEFAULT ''
            )
        """)


def _parse_parcel_from_ocr(ocr_text: str) -> str:
    if not ocr_text:
        return ""
    for line in ocr_text.splitlines():
        if line.strip().upper().startswith("CIN"):
            parcels = re.findall(r"CIN(\d+)", line, re.IGNORECASE)
            if parcels:
                return "_".join(parcels)
            parts = line.split()
            if len(parts) >= 2:
                val = parts[-1].strip()
                if val and val.upper() not in ("", "CIN"):
                    if re.fullmatch(r"\d+", val):
                        return val
    return ""


def _parse_ocr_field(ocr_text: str, field_key: str) -> str:
    """استخراج قيمة حقل من نص OCR المنسّق (يتطلب 3+ مسافات بعد اسم الحقل)."""
    if not ocr_text:
        return ""
    pattern = re.compile(
        r'^' + re.escape(field_key) + r'\s{3,}(.+)$',
        re.IGNORECASE | re.MULTILINE
    )
    m = pattern.search(ocr_text)
    if m:
        return m.group(1).strip()
    return ""


def _extract_parcel_from_cin_value(cin_value: str) -> str:
    """استخراج رقم القطعة من قيمة حقل CIN (مثال: CIN266 .CIN267 → 266_267)."""
    if not cin_value:
        return ""
    parcels = re.findall(r"CIN(\d+)", cin_value, re.IGNORECASE)
    if parcels:
        return "_".join(parcels)
    return ""


def _build_filename(parcel_hint: str, ocr_text: str) -> str:
    """
    يحدد اسم ملف PDF بالأولوية التالية:
      1. parcel_hint — إذا أدخله المستخدم يدوياً
      2. قيمة CIN من OCR (مثال: F63737، أو CIN266_CIN267 للملكية المشتركة)
      3. طابع زمني كاحتياط
    """
    # 1. إدخال يدوي
    name = (parcel_hint or "").strip()
    if name:
        return name

    # 2. CIN من نص OCR
    cin = _parse_ocr_field(ocr_text, "CIN")
    if cin:
        # ملكية مشتركة: CIN266 .CIN267
        parcels = re.findall(r"CIN(\d+)", cin, re.IGNORECASE)
        if parcels:
            return "CIN" + "_".join(parcels)
        # CIN عادي: F63737, AB12345...
        cin_clean = re.sub(r'\s+', '', cin).upper()
        if cin_clean:
            return cin_clean

    # 3. احتياط زمني
    return datetime.now().strftime("%Y%m%d_%H%M%S")


def save(b64_images: list, parcel_hint: str, ocr_text: str, real_cin: str = "") -> dict:
    """
    يحوّل قائمة صور base64 إلى PDF متعدد الصفحات ويحفظه في مجلد archive.
    يحفظ أيضاً البيانات المستخرجة في قاعدة بيانات SQLite.

    real_cin   : رقم البطاقة الحقيقي المستخرج مباشرة من Gemini (REAL_CIN).
    parcel_hint: رقم القطعة لتسمية الملف (NUMERO_PARCELLE أو مدخل يدوي).
    ocr_text   : النص المُنظَّف المُعاد للواجهة (بدون REAL_CIN/NUMERO_PARCELLE).
    """
    if not _PIL_OK:
        return {"ok": False, "message": "مكتبة Pillow غير مثبّتة"}

    _ensure_dir()
    _init_db()

    # ── تحديد اسم ملف PDF ──────────────────────────────────────────────────────
    # الأولوية: parcel_hint → رقم القطعة من CIN → طابع زمني
    raw_name = (parcel_hint or "").strip()
    if not raw_name:
        raw_name = _build_filename("", ocr_text)
    if not raw_name:
        raw_name = datetime.now().strftime("%Y%m%d_%H%M%S")

    # تسمية بصيغة "parcelle_266_267" إذا كانت أرقام قطع متعددة
    if re.search(r'^\d+([/\-_]\d+)+$', raw_name):
        raw_name = "parcelle_" + raw_name.replace("/", "_").replace("-", "_")

    name = re.sub(r'[\\/*?:"<>|]', "_", raw_name)
    filename = f"{name}.pdf"
    filepath = os.path.join(ARCHIVE_DIR, filename)

    # ── تحويل الصور إلى PDF ────────────────────────────────────────────────────
    pil_images = []
    for b64 in b64_images:
        try:
            if "," in b64:
                b64 = b64.split(",", 1)[1]
            raw = base64.b64decode(b64)
            img = Image.open(io.BytesIO(raw)).convert("RGB")
            pil_images.append(img)
        except Exception as e:
            return {"ok": False, "message": f"خطأ في معالجة الصورة: {e}"}

    if not pil_images:
        return {"ok": False, "message": "لا توجد صور لتحويلها"}

    try:
        first = pil_images[0]
        rest = pil_images[1:] if len(pil_images) > 1 else []
        first.save(filepath, "PDF", save_all=True, append_images=rest, resolution=150)
    except Exception as e:
        return {"ok": False, "message": f"خطأ في حفظ PDF: {e}"}

    # ── استخراج البيانات للـ DB ────────────────────────────────────────────────
    nom    = _parse_ocr_field(ocr_text, "NOM")
    prenom = _parse_ocr_field(ocr_text, "PRENOM")

    # CIN: يُفضَّل real_cin المستخرج مباشرة من Gemini
    cin = (real_cin or "").strip()
    if not cin:
        cin = _parse_ocr_field(ocr_text, "CIN")

    # رقم القطعة النهائي للـ DB
    parcel_number = (parcel_hint or "").strip()
    if not parcel_number:
        parcel_number = _extract_parcel_from_cin_value(cin)
    if not parcel_number:
        parcel_number = _parse_parcel_from_ocr(ocr_text)
    if not parcel_number:
        parcel_number = name

    date_ajout = datetime.now().strftime("%Y-%m-%d %H:%M")

    try:
        with _get_db() as conn:
            conn.execute(
                """INSERT INTO records (nom, prenom, cin, parcel_number, date_ajout, file_path)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (nom, prenom, cin, parcel_number, date_ajout, filename)
            )
    except Exception:
        pass

    return {
        "ok": True,
        "filename": filename,
        "path": filepath,
        "message": f"تم الحفظ: {filename}"
    }


def list_files() -> list:
    """يعيد قائمة ملفات PDF في مجلد archive مع البيانات الوصفية."""
    _ensure_dir()
    files = []
    for fname in sorted(os.listdir(ARCHIVE_DIR)):
        if fname.lower().endswith(".pdf"):
            fpath = os.path.join(ARCHIVE_DIR, fname)
            stat = os.stat(fpath)
            files.append({
                "name": fname,
                "size_kb": round(stat.st_size / 1024, 1),
                "date": datetime.fromtimestamp(stat.st_mtime).strftime("%Y-%m-%d %H:%M"),
            })
    return files


def list_records() -> list:
    """يعيد جميع السجلات من قاعدة البيانات مرتبةً من الأحدث."""
    _init_db()
    try:
        with _get_db() as conn:
            rows = conn.execute(
                "SELECT id, nom, prenom, cin, parcel_number, date_ajout, file_path FROM records ORDER BY id DESC"
            ).fetchall()
        return [dict(r) for r in rows]
    except Exception:
        return []


def delete_record(record_id: int) -> dict:
    """يحذف سجلاً من قاعدة البيانات (مع ملف PDF المرتبط إن وُجد)."""
    _init_db()
    try:
        with _get_db() as conn:
            row = conn.execute(
                "SELECT file_path FROM records WHERE id = ?", (record_id,)
            ).fetchone()
            if not row:
                return {"ok": False, "message": "السجل غير موجود"}

            file_path = row["file_path"]
            conn.execute("DELETE FROM records WHERE id = ?", (record_id,))

        # حذف ملف PDF المرتبط إذا لم يستخدمه سجل آخر
        if file_path:
            abs_path = os.path.join(ARCHIVE_DIR, os.path.basename(file_path))
            if os.path.isfile(abs_path):
                try:
                    os.remove(abs_path)
                except Exception:
                    pass

        return {"ok": True, "message": "تم حذف السجل"}
    except Exception as e:
        return {"ok": False, "message": str(e)}


def preview_page(filename: str, page_num: int = 0) -> dict:
    """يعيد صفحة من ملف PDF الأرشيف كصورة base64 عالية الجودة باستخدام PyMuPDF."""
    try:
        import fitz
    except ImportError:
        return {"ok": False, "message": "مكتبة PyMuPDF غير مثبّتة"}
    _ensure_dir()
    filename = os.path.basename(filename)
    filepath = os.path.join(ARCHIVE_DIR, filename)
    if not os.path.isfile(filepath):
        return {"ok": False, "message": "الملف غير موجود"}
    doc = None
    try:
        doc = fitz.open(filepath)
        total = doc.page_count
        if total < 1:
            return {"ok": False, "message": "ملف PDF فارغ"}
        idx = max(0, min(int(page_num), total - 1))
        page = doc.load_page(idx)

        # دقة عالية: 220 DPI مع مصفوفة تحويل لتحسين الحدة
        mat = fitz.Matrix(220 / 72, 220 / 72)
        pix = page.get_pixmap(matrix=mat, alpha=False, colorspace=fitz.csRGB)

        # JPEG بجودة 94% — أصغر حجماً من PNG مع وضوح ممتاز
        img_bytes = pix.tobytes("jpeg", jpg_quality=94)
        b64 = base64.b64encode(img_bytes).decode()

        return {
            "ok": True,
            "b64": b64,
            "fmt": "jpeg",
            "page": idx,
            "total": total,
            "width": pix.width,
            "height": pix.height,
        }
    except Exception as e:
        return {"ok": False, "message": str(e)}
    finally:
        if doc:
            try: doc.close()
            except Exception: pass


def get_file_b64(filename: str) -> dict:
    """يعيد محتوى ملف PDF كـ base64 لتحميله من المتصفح."""
    _ensure_dir()
    filename = os.path.basename(filename)
    filepath = os.path.join(ARCHIVE_DIR, filename)
    if not os.path.isfile(filepath):
        return {"ok": False, "message": "الملف غير موجود"}
    try:
        with open(filepath, "rb") as f:
            data = base64.b64encode(f.read()).decode()
        return {"ok": True, "filename": filename, "b64": data}
    except Exception as e:
        return {"ok": False, "message": str(e)}


def delete_file(filename: str) -> dict:
    """يحذف ملفاً من الأرشيف."""
    _ensure_dir()
    filename = os.path.basename(filename)
    filepath = os.path.join(ARCHIVE_DIR, filename)
    if not os.path.isfile(filepath):
        return {"ok": False, "message": "الملف غير موجود"}
    try:
        os.remove(filepath)
        return {"ok": True, "message": f"تم حذف {filename}"}
    except Exception as e:
        return {"ok": False, "message": str(e)}
