"""
أداة Gemini OCR — استخراج بيانات البطاقة الوطنية ووصولات عقود الملكية
باستخدام Google Gemini API — Enterprise-Grade, Zero-Error Standard
"""
import os
import re
import json
import base64
import io
from datetime import datetime

_SETTINGS_PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), "settings.json")


def _load_api_key() -> str:
    """يقرأ المفتاح من settings.json أولاً، ثم من متغير البيئة كاحتياط."""
    try:
        if os.path.isfile(_SETTINGS_PATH):
            with open(_SETTINGS_PATH, "r", encoding="utf-8") as f:
                data = json.load(f)
            key = data.get("GEMINI_API_KEY", "").strip()
            if key:
                return key
    except Exception:
        pass
    return os.environ.get("GEMINI_API_KEY", "").strip()


def save_api_key(key: str) -> dict:
    """يحفظ مفتاح Gemini API في settings.json."""
    try:
        data = {}
        if os.path.isfile(_SETTINGS_PATH):
            try:
                with open(_SETTINGS_PATH, "r", encoding="utf-8") as f:
                    data = json.load(f)
            except Exception:
                data = {}
        data["GEMINI_API_KEY"] = key.strip()
        with open(_SETTINGS_PATH, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        return {"ok": True}
    except Exception as e:
        return {"ok": False, "message": str(e)}


def get_key_status() -> dict:
    """يتحقق من وجود مفتاح API ومصدره."""
    key = _load_api_key()
    if not key:
        return {"ok": False, "source": "none", "masked": ""}
    masked = key[:6] + "•" * max(0, len(key) - 10) + key[-4:] if len(key) > 10 else "••••••"
    source = "file"
    try:
        if os.path.isfile(_SETTINGS_PATH):
            with open(_SETTINGS_PATH, "r", encoding="utf-8") as f:
                d = json.load(f)
            if d.get("GEMINI_API_KEY", "").strip() == key:
                source = "file"
            else:
                source = "env"
        else:
            source = "env"
    except Exception:
        source = "env"
    return {"ok": True, "source": source, "masked": masked}


try:
    from google import genai
    from google.genai import types
    _GENAI_OK = True
except ImportError:
    _GENAI_OK = False

try:
    from PIL import Image
    _PIL_OK = True
except ImportError:
    _PIL_OK = False


_PROMPT = """You are an expert Moroccan legal data extractor. Your task is to analyze an ID card and a handwritten land registry receipt with 100% accuracy.

DO NOT guess or hallucinate. If a field is completely illegible, write "ILLISIBLE".

Pay extreme attention to the handwritten blue ink on the receipt.

EXTRACTION RULES:

Extract the standard fields: NOM, NOM AR, PRENOM, PRENOM AR, NOM PERE, NOM PERE AR, NOM MERE, NOM MERE AR, TELEPHONE, ADRESSE, ADRESSE AR, DATE NAISSANCE.

REAL_CIN (Hidden Field): Always extract the actual ID number printed on the ID card (e.g., F367315) and place it in a line starting with "REAL_CIN".

NUMERO_PARCELLE (Hidden Field): To extract the NUMERO_PARCELLE (Parcel Number), you MUST look specifically for the large, printed numbers (often 4 digits, e.g., 0239, 0240, 0265, 0266) located inside a rounded rectangular box near the top center of the Soritopo receipt, just below the contract number (صفقة رقم). These printed numbers (often in red ink on the original) are the definitive and official parcel numbers.

Do NOT rely primarily on the handwritten numbers next to the word "القطعة", as they can be illegible or misleading.

Always extract the number exactly as printed in that box (e.g., 0239).

If there are multiple receipts uploaded together, extract all the printed numbers from those boxes and separate them with a slash (e.g., 0239/0240/0241/0242). Place this final string in the NUMERO_PARCELLE hidden field.

THE "ET CONSORT" BUSINESS LOGIC (APPLY STRICTLY):
Read the handwritten Arabic receipt carefully.

IF you see the phrase "و من معه" (and his consorts) AND there are multiple parcels:

Append " et Consort" to the French PRENOM.

Append " و من معه" to the Arabic PRENOM AR.

Set the output "CIN" field to join the parcels: "CIN[Parcel1] .CIN[Parcel2]" (e.g., CIN266 .CIN267).

ELSE (Individual property):

Output the standard names.

Set the output "CIN" field to the exact same value as the ID card.

OUTPUT FORMAT:
Return ONLY the following template, preserving exact line breaks and spacing:
NOM                    [Value]
NOM AR                 [Value]
PRENOM                 [Value]
PRENOM AR              [Value]
NOM PERE               [Value]
NOM PERE AR            [Value]
NOM MERE               [Value]
NOM MERE AR            [Value]
NOM CONJOINT

NOM CONJOINT AR

CIN                    [Value based on the rules]

TELEPHONE              [Value]

ADRESSE                [Value]

ADRESSE AR             [Value]

DATE NAISSANCE         [Value]

SITUATION FAMILIALE

NATIONALITE            Marocaine
REAL_CIN               [Actual ID Card Number]
NUMERO_PARCELLE        [Parcel Numbers separated by /]"""


# ─── نماذج مرتبة حسب الأولوية (الأقوى أولاً) ─────────────────────────────────
_MODELS = [
    "gemini-1.5-pro",
    "gemini-2.5-pro",
    "gemini-2.5-flash",
    "gemini-2.0-flash",
    "gemini-1.5-flash",
    "gemini-2.0-flash-lite",
]


def _parse_field(text: str, field_key: str) -> str:
    """يستخرج قيمة حقل من نص Gemini بشكل آمن."""
    if not text:
        return ""
    try:
        pattern = re.compile(
            r'^' + re.escape(field_key) + r'\s+(.+)$',
            re.IGNORECASE | re.MULTILINE
        )
        m = pattern.search(text)
        if m:
            return m.group(1).strip()
    except Exception:
        pass
    return ""


def _extract_hidden_fields(raw_text: str) -> tuple:
    """
    يستخرج REAL_CIN و NUMERO_PARCELLE من نص Gemini الخام ويحذفهما.
    يُعيد: (clean_text, real_cin, parcel_number)
    """
    real_cin = ""
    parcel_number = ""

    try:
        # استخراج REAL_CIN
        m_cin = re.search(
            r'^REAL_CIN\s+(.+)$',
            raw_text, re.IGNORECASE | re.MULTILINE
        )
        if m_cin:
            real_cin = m_cin.group(1).strip()

        # استخراج NUMERO_PARCELLE
        m_parcel = re.search(
            r'^NUMERO_PARCELLE\s+(.+)$',
            raw_text, re.IGNORECASE | re.MULTILINE
        )
        if m_parcel:
            parcel_number = m_parcel.group(1).strip()
    except Exception:
        pass

    # حذف السطرين من النص المُرسَل للواجهة
    try:
        clean = re.sub(
            r'^REAL_CIN\s+.*$', '',
            raw_text, flags=re.IGNORECASE | re.MULTILINE
        )
        clean = re.sub(
            r'^NUMERO_PARCELLE\s+.*$', '',
            clean, flags=re.IGNORECASE | re.MULTILINE
        )
        # إزالة أسطر فارغة متكررة
        clean = re.sub(r'\n{3,}', '\n\n', clean).strip()
    except Exception:
        clean = raw_text

    return clean, real_cin, parcel_number


def _load_and_resize(b64: str, max_side: int = 1800) -> "Image.Image":
    """تحميل صورة base64 وتغيير حجمها للحد الأقصى المسموح."""
    if "," in b64:
        b64 = b64.split(",", 1)[1]
    raw = base64.b64decode(b64)
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    w, h = img.size
    if max(w, h) > max_side:
        ratio = max_side / max(w, h)
        img = img.resize((int(w * ratio), int(h * ratio)), Image.LANCZOS)
    return img


def _pil_to_bytes(pil_img: "Image.Image", fmt: str = "JPEG") -> bytes:
    buf = io.BytesIO()
    pil_img.save(buf, format=fmt, quality=95)
    return buf.getvalue()


def run(b64_images: list) -> dict:
    """
    استخراج البيانات باستخدام Gemini Vision API — Enterprise-Grade.
    يقبل قائمة صور بتنسيق base64 data-URL.
    يُعيد {"ok", "text", "real_cin", "parcel", "model", "timestamp"}.
    """
    ts = datetime.now().strftime("%H:%M:%S")

    if not _GENAI_OK:
        return {"ok": False, "message": "مكتبة google-genai غير مثبّتة.", "timestamp": ts}
    if not _PIL_OK:
        return {"ok": False, "message": "Pillow غير مثبّت.", "timestamp": ts}
    if not b64_images:
        return {"ok": False, "message": "لم تُرفع أي صورة.", "timestamp": ts}

    api_key = _load_api_key()
    if not api_key:
        return {
            "ok": False,
            "message": "GEMINI_API_KEY غير موجود. أضفه في إعدادات Gemini داخل التطبيق.",
            "timestamp": ts,
        }

    # تحضير الصور مرة واحدة قبل حلقة النماذج
    contents = []
    try:
        for b64 in b64_images:
            if not b64:
                continue
            try:
                pil_img = _load_and_resize(b64)
                img_bytes = _pil_to_bytes(pil_img)
                contents.append(
                    types.Part.from_bytes(data=img_bytes, mime_type="image/jpeg")
                )
            except Exception as img_err:
                return {"ok": False, "message": f"خطأ في معالجة الصورة: {img_err}", "timestamp": ts}

        if not contents:
            return {"ok": False, "message": "لم تُحمَّل أي صورة صالحة.", "timestamp": ts}

        contents.append(types.Part.from_text(text=_PROMPT))
    except Exception as prep_err:
        return {"ok": False, "message": f"خطأ في تحضير الصور: {prep_err}", "timestamp": ts}

    # تهيئة العميل
    try:
        client = genai.Client(api_key=api_key)
    except Exception as client_err:
        return {"ok": False, "message": f"خطأ في تهيئة Gemini Client: {client_err}", "timestamp": ts}

    # المحاولة مع كل نموذج بالترتيب
    last_error = ""
    for model_name in _MODELS:
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=contents,
            )

            # التحقق من الاستجابة
            raw = ""
            try:
                raw = response.text.strip() if response.text else ""
            except Exception:
                raw = ""

            if not raw:
                last_error = f"النموذج {model_name} أعاد استجابة فارغة"
                continue

            # استخراج الحقول المخفية وتنظيف النص
            clean_text, real_cin, parcel_number = _extract_hidden_fields(raw)

            # إذا لم يُستخرج REAL_CIN، نحاول استخراجه من حقل CIN العادي كاحتياط
            if not real_cin:
                try:
                    cin_val = _parse_field(raw, "CIN")
                    # إذا بدا رقم CIN حقيقياً (حروف + أرقام، وليس بصيغة CINxxx)
                    if cin_val and not re.search(r'CIN\d+', cin_val, re.IGNORECASE):
                        real_cin = cin_val
                except Exception:
                    pass

            return {
                "ok": True,
                "text": clean_text,
                "real_cin": real_cin,
                "parcel": parcel_number,
                "model": model_name,
                "timestamp": ts,
            }

        except Exception as e:
            err = str(e)
            last_error = f"[{model_name}] {err}"
            # أخطاء الكوتا أو النموذج غير متاح — جرّب التالي
            if any(code in err for code in ["429", "404", "503", "QUOTA", "RESOURCE_EXHAUSTED", "overloaded"]):
                continue
            # خطأ مفتاح خاطئ أو شبكة — توقف فوراً
            return {"ok": False, "message": f"خطأ في Gemini API: {err}", "timestamp": ts}

    return {
        "ok": False,
        "message": f"تجاوزت الكوتا على جميع النماذج المتاحة. فعّل الفوترة على مفتاحك في Google AI Studio.\n{last_error[:400]}",
        "timestamp": ts,
    }
