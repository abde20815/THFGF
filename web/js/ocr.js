/**
 * أداة استخراج البيانات — Gemini AI فقط
 * قارئ بطاقة التعريف الوطنية وعقود الملكية
 */

let _ocrImages = []; // { b64: string, name: string }[]
let _hiddenParcel  = ""; // رقم القطعة المستخرج من Gemini (NUMERO_PARCELLE)
let _hiddenRealCin = ""; // رقم البطاقة الحقيقي المستخرج من Gemini (REAL_CIN)

function ocrInit() {
    const dropzone = document.getElementById("ocrDropzone");
    if (!dropzone) return;

    dropzone.addEventListener("dragover", (e) => {
        e.preventDefault();
        dropzone.classList.add("dragover");
    });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
    dropzone.addEventListener("drop", (e) => {
        e.preventDefault();
        dropzone.classList.remove("dragover");
        const files = Array.from(e.dataTransfer.files).filter(f => f.type.startsWith("image/"));
        files.forEach(f => _loadOcrFile(f));
    });

    libraryRefresh();
    _loadKeyStatus();
}

/* ══════════════════════════════════════════════════
   إعدادات Gemini API Key
   ══════════════════════════════════════════════════ */

function toggleGeminiSettings() {
    const panel = document.getElementById("geminiSettingsPanel");
    if (!panel) return;
    const isHidden = panel.style.display === "none";
    panel.style.display = isHidden ? "block" : "none";
    if (isHidden) _loadKeyStatus();
}

async function _loadKeyStatus() {
    const badge = document.getElementById("geminiKeyBadge");
    try {
        const status = await eel.gemini_get_key_status()();
        if (badge) {
            if (status.ok) {
                const src = status.source === "file" ? "محفوظ في الإعدادات" : "من متغير البيئة";
                badge.textContent = `✔ ${src}: ${status.masked}`;
                badge.style.cssText = "background:rgba(34,168,99,0.12);color:#22a863;border:1px solid rgba(34,168,99,0.25)";
            } else {
                badge.textContent = "⚠ لا يوجد مفتاح";
                badge.style.cssText = "background:rgba(231,76,60,0.12);color:#e74c3c;border:1px solid rgba(231,76,60,0.25)";
            }
        }
    } catch (e) {
        if (badge) badge.textContent = "";
    }
}

async function saveGeminiKey() {
    const input = document.getElementById("geminiKeyInput");
    const key = (input?.value || "").trim();
    if (!key) {
        appendLog("يرجى إدخال مفتاح API.", "error");
        return;
    }
    try {
        const result = await eel.gemini_save_key(key)();
        if (result.ok) {
            appendLog("✔ تم حفظ مفتاح Gemini API بنجاح.", "success");
            if (input) input.value = "";
            await _loadKeyStatus();
        } else {
            appendLog("فشل الحفظ: " + (result.message || "خطأ غير معروف"), "error");
        }
    } catch (e) {
        appendLog("خطأ في حفظ المفتاح: " + e, "error");
    }
}

function toggleKeyVisibility() {
    const input = document.getElementById("geminiKeyInput");
    const btn = document.getElementById("geminiKeyVisBtn");
    if (!input) return;
    if (input.type === "password") {
        input.type = "text";
        if (btn) btn.innerHTML = '<i class="fa-solid fa-eye-slash"></i>';
    } else {
        input.type = "password";
        if (btn) btn.innerHTML = '<i class="fa-solid fa-eye"></i>';
    }
}

function ocrPickFiles() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.multiple = true;
    input.onchange = (e) => {
        Array.from(e.target.files).forEach(f => _loadOcrFile(f));
    };
    input.click();
}

function _loadOcrFile(file) {
    const reader = new FileReader();
    reader.onload = (e) => {
        const entry = { b64: e.target.result, name: file.name };
        _ocrImages.push(entry);
        _renderAllPreviews();
    };
    reader.readAsDataURL(file);
}

function _renderAllPreviews() {
    const grid = document.getElementById("ocrPreviewGrid");
    if (!grid) return;
    grid.innerHTML = "";

    _ocrImages.forEach((img, idx) => {
        const item = document.createElement("div");
        item.className = "ocr-preview-item";
        item.innerHTML = `
            <button class="ocr-remove-btn" onclick="_removeOcrImage(${idx})" title="حذف">✕</button>
            <img src="${img.b64}" alt="${img.name}" class="ocr-thumb">
            <span class="ocr-fname">${img.name}</span>
        `;
        grid.appendChild(item);
    });

    const addCard = document.createElement("div");
    addCard.className = "ocr-add-card";
    addCard.onclick = ocrPickFiles;
    addCard.innerHTML = `
        <i class="fa-solid fa-plus"></i>
        <span>إضافة صورة</span>
    `;
    grid.appendChild(addCard);

    const countEl = document.getElementById("ocrImageCount");
    if (countEl) countEl.textContent = _ocrImages.length
        ? `${_ocrImages.length} صورة جاهزة`
        : "";
}

function _removeOcrImage(idx) {
    _ocrImages.splice(idx, 1);
    _renderAllPreviews();
}

function ocrClearAll() {
    _ocrImages = [];
    _hiddenParcel = "";
    _renderAllPreviews();
    const out = document.getElementById("ocrOutput");
    if (out) out.value = "";
    const lbl = document.getElementById("ocrEngineLabel");
    if (lbl) lbl.textContent = "";
    const status = document.getElementById("archiveSaveStatus");
    if (status) status.textContent = "";
}

/* ══════════════════════════════════════════════════
   Gemini AI — المحرك الوحيد للاستخراج
   ══════════════════════════════════════════════════ */

async function ocrProcessGemini() {
    if (!_ocrImages.length) {
        appendLog("يرجى رفع صورة واحدة على الأقل.", "error");
        return;
    }

    const gemBtn = document.getElementById("ocrGeminiBtn");
    if (gemBtn) {
        gemBtn.disabled = true;
        gemBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Gemini يحلّل...';
    }

    const out = document.getElementById("ocrOutput");
    if (out) out.value = "✨ جاري إرسال الصور إلى Gemini AI...";

    appendLog(`Gemini AI — ${_ocrImages.length} صورة`, "info");

    try {
        const b64List = _ocrImages.map(img => img.b64);
        const result = await eel.run_ocr_gemini(b64List)();
        if (result.ok) {
            if (out) out.value = result.text;
            _hiddenParcel  = result.parcel   || ""; // NUMERO_PARCELLE
            _hiddenRealCin = result.real_cin || ""; // REAL_CIN (رقم البطاقة الحقيقي)
            const modelUsed = result.model || "Gemini AI";
            const lbl = document.getElementById("ocrEngineLabel");
            if (lbl) lbl.textContent = `— ${modelUsed}`;
            appendLog(`✔ تم استخراج البيانات بنجاح (${modelUsed}).`, "success");

            // حفظ تلقائي في الخلفية بعد نجاح Gemini
            _autoSaveAfterGemini(result.text);
        } else {
            if (out) out.value = "❌ " + (result.message || "فشل Gemini في استخراج البيانات.");
            appendLog("فشل Gemini: " + result.message, "error");
        }
    } catch (e) {
        if (out) out.value = "❌ خطأ في الاتصال بـ Gemini API.";
        appendLog("خطأ Gemini: " + e, "error");
    } finally {
        if (gemBtn) {
            gemBtn.disabled = false;
            gemBtn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> استخراج بـ Gemini AI';
        }
    }
}

/** حفظ تلقائي في الخلفية بعد نجاح Gemini */
async function _autoSaveAfterGemini(ocrText) {
    try {
        const manualHint = (document.getElementById("ocrParcelInput")?.value || "").trim();
        const parcelHint = manualHint || _hiddenParcel;
        const b64List = _ocrImages.map(img => img.b64);
        const result = await eel.archive_save(b64List, parcelHint, ocrText, _hiddenRealCin)();
        if (result.ok) {
            const status = document.getElementById("archiveSaveStatus");
            if (status) {
                status.textContent = `✔ تم الحفظ تلقائياً: ${result.filename}`;
                status.style.color = "#22a863";
            }
            appendLog(`📁 تم الأرشفة التلقائية: ${result.filename}`, "success");
            await libraryRefresh();
        }
    } catch (e) {
        appendLog("تحذير: فشل الحفظ التلقائي — " + e, "error");
    }
}

function ocrCopyResult() {
    const out = document.getElementById("ocrOutput");
    if (!out || !out.value.trim()) {
        appendLog("لا يوجد نص للنسخ.", "error");
        return;
    }
    navigator.clipboard.writeText(out.value).then(() => {
        const btn = document.getElementById("ocrCopyBtn");
        if (btn) {
            const orig = btn.innerHTML;
            btn.innerHTML = '<i class="fa-solid fa-check"></i> تم النسخ';
            setTimeout(() => { btn.innerHTML = orig; }, 2000);
        }
        appendLog("✔ تم نسخ النتيجة.", "success");
    }).catch(() => {
        out.select();
        document.execCommand("copy");
    });
}

/* ══════════════════════════════════════════════════
   مخزن الأرشيف — ملفات PDF
   ══════════════════════════════════════════════════ */

async function archiveSave() {
    const btn    = document.getElementById("archiveSaveBtn");
    const status = document.getElementById("archiveSaveStatus");
    const out    = document.getElementById("ocrOutput");

    if (!_ocrImages || _ocrImages.length === 0) {
        if (status) { status.textContent = "⚠ لا توجد صور محملة."; status.style.color = "#e67e22"; }
        return;
    }

    const manualHint = (document.getElementById("ocrParcelInput")?.value || "").trim();
    const parcelHint = manualHint || _hiddenParcel;
    const ocrText    = out ? out.value : "";

    if (btn) btn.disabled = true;
    if (status) { status.textContent = "⏳ جاري الحفظ..."; status.style.color = "var(--text-secondary)"; }

    try {
        const b64List = _ocrImages.map(img => img.b64);
        const result  = await eel.archive_save(b64List, parcelHint, ocrText, _hiddenRealCin)();
        if (result.ok) {
            if (status) { status.textContent = `✔ ${result.message}`; status.style.color = "#22a863"; }
            appendLog(`تم حفظ الملف: ${result.filename}`, "success");
            await libraryRefresh();
        } else {
            if (status) { status.textContent = `❌ ${result.message}`; status.style.color = "#e74c3c"; }
            appendLog("فشل الحفظ: " + result.message, "error");
        }
    } catch (e) {
        if (status) { status.textContent = "❌ خطأ في الاتصال بالخادم."; status.style.color = "#e74c3c"; }
        appendLog("خطأ في archiveSave: " + e, "error");
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function _downloadFile(filename) {
    appendLog(`⬇ جاري تحضير ${filename} للتحميل...`, "info");
    try {
        const result = await eel.archive_download(filename)();
        if (!result.ok) { appendLog("فشل التحميل: " + result.message, "error"); return; }
        const link = document.createElement("a");
        link.href = `data:application/pdf;base64,${result.b64}`;
        link.download = result.filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        appendLog(`✔ تم تحميل ${result.filename}`, "success");
    } catch (e) {
        appendLog("خطأ في التحميل: " + e, "error");
    }
}

/* ══════════════════════════════════════════════════════════════
   مشاهد PDF احترافي — عالي الجودة مع تكبير/تصغير ولوحة مفاتيح
   ══════════════════════════════════════════════════════════════ */
let _pdfPreviewFile  = "";
let _pdfPreviewPage  = 0;
let _pdfPreviewTotal = 1;
let _pdfZoom         = 1.0;   // مستوى التكبير الحالي
let _pdfImgW         = 0;     // عرض الصورة الأصلي بالبكسل
let _pdfImgH         = 0;

const _PDF_ZOOM_STEPS = [0.5, 0.67, 0.75, 0.85, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0];

function _closePdfPreview() {
    const modal = document.getElementById("pdfPreviewModal");
    if (modal) modal.style.display = "none";
    _pdfPreviewFile = "";
    document.removeEventListener("keydown", _pdfKeyHandler);
}

function _pdfKeyHandler(e) {
    if (!document.getElementById("pdfPreviewModal") ||
        document.getElementById("pdfPreviewModal").style.display === "none") return;
    if (e.key === "Escape")       { e.preventDefault(); _closePdfPreview(); }
    else if (e.key === "ArrowRight" || e.key === "ArrowDown")  { e.preventDefault(); _pdfPrevPage(); }
    else if (e.key === "ArrowLeft"  || e.key === "ArrowUp")    { e.preventDefault(); _pdfNextPage(); }
    else if (e.key === "+" || e.key === "=") { e.preventDefault(); _pdfZoomIn(); }
    else if (e.key === "-")       { e.preventDefault(); _pdfZoomOut(); }
    else if (e.key === "0")       { e.preventDefault(); _pdfZoomFit(); }
}

function _buildPdfPreviewModal() {
    const modal = document.createElement("div");
    modal.id = "pdfPreviewModal";
    modal.style.cssText = `
        position:fixed;inset:0;z-index:9999;
        background:rgba(5,5,20,0.96);
        display:flex;flex-direction:column;align-items:stretch;justify-content:stretch;`;

    modal.innerHTML = `
    <!-- ─── شريط الأدوات العلوي ─── -->
    <div id="pdfToolbar" style="
        display:flex;align-items:center;gap:8px;flex-shrink:0;
        padding:8px 16px;background:#12122a;
        border-bottom:1px solid rgba(255,255,255,0.07);
        box-shadow:0 2px 12px rgba(0,0,0,0.5);">

        <!-- اسم الملف -->
        <span id="pdfPreviewTitle" style="
            font-family:monospace;font-weight:700;font-size:0.88rem;
            color:#f87171;letter-spacing:1px;direction:ltr;
            flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span>

        <!-- ─── تنقل الصفحات ─── -->
        <div style="display:flex;align-items:center;gap:4px;background:rgba(255,255,255,0.05);
                    border-radius:8px;padding:3px 6px;">
            <button onclick="_pdfGoFirst()" title="الصفحة الأولى"
                style="background:none;border:none;color:#94a3b8;cursor:pointer;padding:3px 6px;
                       font-size:0.85rem;border-radius:4px;transition:color .15s"
                onmouseover="this.style.color='#f1f5f9'" onmouseout="this.style.color='#94a3b8'">
                <i class="fa-solid fa-angles-right"></i>
            </button>
            <button onclick="_pdfPrevPage()" title="السابق (→)"
                style="background:none;border:none;color:#94a3b8;cursor:pointer;padding:3px 6px;
                       font-size:0.85rem;border-radius:4px;transition:color .15s"
                onmouseover="this.style.color='#f1f5f9'" onmouseout="this.style.color='#94a3b8'">
                <i class="fa-solid fa-chevron-right"></i>
            </button>
            <span style="display:flex;align-items:center;gap:4px">
                <input id="pdfPageInput" type="number" min="1"
                    style="width:38px;text-align:center;background:#1e1e3a;border:1px solid rgba(255,255,255,0.1);
                           border-radius:4px;color:#f1f5f9;font-size:0.82rem;padding:2px 4px"
                    onchange="_pdfGoToPage(this.value)">
                <span id="pdfPageInfo" style="color:#64748b;font-size:0.82rem;font-family:monospace">/ 1</span>
            </span>
            <button onclick="_pdfNextPage()" title="التالي (←)"
                style="background:none;border:none;color:#94a3b8;cursor:pointer;padding:3px 6px;
                       font-size:0.85rem;border-radius:4px;transition:color .15s"
                onmouseover="this.style.color='#f1f5f9'" onmouseout="this.style.color='#94a3b8'">
                <i class="fa-solid fa-chevron-left"></i>
            </button>
            <button onclick="_pdfGoLast()" title="الصفحة الأخيرة"
                style="background:none;border:none;color:#94a3b8;cursor:pointer;padding:3px 6px;
                       font-size:0.85rem;border-radius:4px;transition:color .15s"
                onmouseover="this.style.color='#f1f5f9'" onmouseout="this.style.color='#94a3b8'">
                <i class="fa-solid fa-angles-left"></i>
            </button>
        </div>

        <!-- فاصل -->
        <div style="width:1px;height:24px;background:rgba(255,255,255,0.1)"></div>

        <!-- ─── أدوات التكبير ─── -->
        <div style="display:flex;align-items:center;gap:4px;background:rgba(255,255,255,0.05);
                    border-radius:8px;padding:3px 6px;">
            <button onclick="_pdfZoomOut()" title="تصغير (-)"
                style="background:none;border:none;color:#94a3b8;cursor:pointer;padding:3px 8px;
                       font-size:0.9rem;border-radius:4px;transition:color .15s"
                onmouseover="this.style.color='#f1f5f9'" onmouseout="this.style.color='#94a3b8'">
                <i class="fa-solid fa-minus"></i>
            </button>
            <button id="pdfZoomLabel" onclick="_pdfZoomFit()" title="ملاءمة الصفحة (0)"
                style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);
                       color:#e2e8f0;cursor:pointer;padding:2px 8px;border-radius:4px;
                       font-size:0.78rem;font-family:monospace;min-width:52px;text-align:center">
                100%
            </button>
            <button onclick="_pdfZoomIn()" title="تكبير (+)"
                style="background:none;border:none;color:#94a3b8;cursor:pointer;padding:3px 8px;
                       font-size:0.9rem;border-radius:4px;transition:color .15s"
                onmouseover="this.style.color='#f1f5f9'" onmouseout="this.style.color='#94a3b8'">
                <i class="fa-solid fa-plus"></i>
            </button>
            <button onclick="_pdfZoomReset()" title="حجم حقيقي 100%"
                style="background:none;border:none;color:#94a3b8;cursor:pointer;padding:3px 6px;
                       font-size:0.78rem;border-radius:4px;transition:color .15s"
                onmouseover="this.style.color='#f1f5f9'" onmouseout="this.style.color='#94a3b8'">
                <i class="fa-solid fa-expand"></i>
            </button>
        </div>

        <!-- فاصل -->
        <div style="width:1px;height:24px;background:rgba(255,255,255,0.1)"></div>

        <!-- تحميل + إغلاق -->
        <button id="pdfPreviewDl" title="تحميل PDF"
            style="background:rgba(59,130,246,0.15);border:1px solid rgba(59,130,246,0.3);
                   color:#93c5fd;cursor:pointer;padding:5px 12px;border-radius:6px;
                   font-size:0.8rem;transition:background .15s"
            onmouseover="this.style.background='rgba(59,130,246,0.25)'"
            onmouseout="this.style.background='rgba(59,130,246,0.15)'">
            <i class="fa-solid fa-download"></i> تحميل
        </button>
        <button onclick="_closePdfPreview()" title="إغلاق (Esc)"
            style="background:rgba(239,68,68,0.15);border:1px solid rgba(239,68,68,0.3);
                   color:#fca5a5;cursor:pointer;padding:5px 12px;border-radius:6px;
                   font-size:0.8rem;transition:background .15s"
            onmouseover="this.style.background='rgba(239,68,68,0.28)'"
            onmouseout="this.style.background='rgba(239,68,68,0.15)'">
            <i class="fa-solid fa-xmark"></i> إغلاق
        </button>
    </div>

    <!-- ─── منطقة عرض الصفحة ─── -->
    <div id="pdfCanvasArea" style="
        flex:1;overflow:auto;
        display:flex;align-items:flex-start;justify-content:center;
        background:repeating-conic-gradient(#1a1a2e 0% 25%,#1e1e36 0% 50%) 0 0 / 24px 24px;
        padding:24px;">

        <!-- غلاف الصورة مع ظل الورقة -->
        <div id="pdfPageWrap" style="
            position:relative;flex-shrink:0;
            box-shadow:0 8px 40px rgba(0,0,0,0.7),0 2px 8px rgba(0,0,0,0.5);
            border-radius:2px;overflow:hidden;
            background:#fff;transform-origin:top center;">

            <img id="pdfPreviewImg" src="" alt=""
                 style="display:block;image-rendering:high-quality;
                        image-rendering:-webkit-optimize-contrast;
                        width:100%;height:auto;vertical-align:bottom"/>

            <!-- طبقة التحميل فوق الصورة -->
            <div id="pdfPreviewLoading" style="
                position:absolute;inset:0;
                background:rgba(255,255,255,0.92);
                display:flex;flex-direction:column;align-items:center;justify-content:center;
                gap:12px;font-family:'Cairo',sans-serif;">
                <div style="width:40px;height:40px;border:3px solid #e2e8f0;
                            border-top-color:#6366f1;border-radius:50%;animation:spin 0.8s linear infinite"></div>
                <span style="color:#475569;font-size:0.85rem">جاري التحميل...</span>
            </div>
        </div>
    </div>

    <!-- ─── شريط الحالة السفلي ─── -->
    <div style="display:flex;justify-content:center;align-items:center;gap:16px;
                padding:5px 16px;background:#12122a;flex-shrink:0;
                border-top:1px solid rgba(255,255,255,0.05)">
        <span id="pdfStatusBar" style="color:#475569;font-size:0.75rem;font-family:monospace">—</span>
    </div>`;

    document.body.appendChild(modal);

    // إضافة CSS animation للسبينر
    if (!document.getElementById("pdfSpinStyle")) {
        const s = document.createElement("style");
        s.id = "pdfSpinStyle";
        s.textContent = "@keyframes spin{to{transform:rotate(360deg)}}";
        document.head.appendChild(s);
    }
}

function _pdfApplyZoom() {
    const wrap = document.getElementById("pdfPageWrap");
    const area = document.getElementById("pdfCanvasArea");
    const label = document.getElementById("pdfZoomLabel");
    if (!wrap || !area) return;

    const areaW = area.clientWidth - 48; // padding
    const imgW  = _pdfImgW || 800;

    let displayW;
    if (_pdfZoom === 0) {
        // ملاءمة تلقائية
        displayW = Math.min(areaW, imgW);
    } else {
        displayW = Math.round(imgW * _pdfZoom);
    }
    wrap.style.width = displayW + "px";
    if (label) label.textContent = _pdfZoom === 0 ? "ملاءمة" : Math.round(_pdfZoom * 100) + "%";

    const status = document.getElementById("pdfStatusBar");
    if (status && _pdfImgW && _pdfImgH) {
        status.textContent = `${_pdfImgW} × ${_pdfImgH} px  ·  ${_pdfZoom === 0 ? "ملاءمة" : Math.round(_pdfZoom * 100) + "%"}`;
    }
}

function _pdfZoomIn() {
    const cur = _pdfZoom === 0 ? 1.0 : _pdfZoom;
    const next = _PDF_ZOOM_STEPS.find(z => z > cur + 0.01);
    _pdfZoom = next || _PDF_ZOOM_STEPS[_PDF_ZOOM_STEPS.length - 1];
    _pdfApplyZoom();
}
function _pdfZoomOut() {
    const cur = _pdfZoom === 0 ? 1.0 : _pdfZoom;
    const prev = [..._PDF_ZOOM_STEPS].reverse().find(z => z < cur - 0.01);
    _pdfZoom = prev || _PDF_ZOOM_STEPS[0];
    _pdfApplyZoom();
}
function _pdfZoomFit() { _pdfZoom = 0; _pdfApplyZoom(); }
function _pdfZoomReset() { _pdfZoom = 1.0; _pdfApplyZoom(); }

function _pdfPrevPage() {
    if (_pdfPreviewPage > 0) _pdfLoadPage(_pdfPreviewPage - 1);
}
function _pdfNextPage() {
    if (_pdfPreviewPage < _pdfPreviewTotal - 1) _pdfLoadPage(_pdfPreviewPage + 1);
}
function _pdfGoFirst() { if (_pdfPreviewPage > 0) _pdfLoadPage(0); }
function _pdfGoLast()  { if (_pdfPreviewPage < _pdfPreviewTotal - 1) _pdfLoadPage(_pdfPreviewTotal - 1); }
function _pdfGoToPage(v) {
    const p = parseInt(v) - 1;
    if (!isNaN(p) && p >= 0 && p < _pdfPreviewTotal && p !== _pdfPreviewPage) _pdfLoadPage(p);
}

async function _pdfLoadPage(pageNum) {
    const img      = document.getElementById("pdfPreviewImg");
    const loading  = document.getElementById("pdfPreviewLoading");
    const info     = document.getElementById("pdfPageInfo");
    const input    = document.getElementById("pdfPageInput");

    if (loading) loading.style.display = "flex";

    try {
        const result = await eel.archive_preview_page(_pdfPreviewFile, pageNum)();
        if (!result.ok) {
            if (loading) {
                loading.innerHTML = `<span style="color:#ef4444;font-size:0.85rem">❌ ${result.message}</span>`;
            }
            return;
        }

        _pdfPreviewPage = result.page;
        _pdfPreviewTotal = result.total;
        _pdfImgW = result.width;
        _pdfImgH = result.height;

        const fmt = result.fmt || "jpeg";
        if (img) {
            img.onload = () => {
                if (loading) loading.style.display = "none";
                _pdfApplyZoom();
                // تمرير للأعلى عند تغيير الصفحة
                const area = document.getElementById("pdfCanvasArea");
                if (area) area.scrollTop = 0;
            };
            img.src = `data:image/${fmt};base64,${result.b64}`;
        }

        if (info)  info.textContent  = `/ ${result.total}`;
        if (input) input.value = result.page + 1;
        if (input) input.max   = result.total;

    } catch (e) {
        if (loading) loading.innerHTML = `<span style="color:#ef4444;font-size:0.85rem">❌ خطأ في التحميل</span>`;
    }
}

async function _previewFile(filename) {
    appendLog(`👁 معاينة ${filename}`, "info");
    _pdfPreviewFile = filename;
    _pdfPreviewPage = 0;
    _pdfZoom        = 0; // ابدأ بملاءمة تلقائية

    if (!document.getElementById("pdfPreviewModal")) {
        _buildPdfPreviewModal();
    }

    // إعادة ضبط الحالة
    const img = document.getElementById("pdfPreviewImg");
    if (img) img.src = "";
    const loading = document.getElementById("pdfPreviewLoading");
    if (loading) {
        loading.style.display = "flex";
        loading.innerHTML = `
            <div style="width:40px;height:40px;border:3px solid #e2e8f0;
                        border-top-color:#6366f1;border-radius:50%;animation:spin 0.8s linear infinite"></div>
            <span style="color:#475569;font-size:0.85rem">جاري التحميل...</span>`;
    }

    document.getElementById("pdfPreviewTitle").textContent = filename;
    document.getElementById("pdfPreviewDl").onclick = () => _downloadFile(filename);
    document.getElementById("pdfPreviewModal").style.display = "flex";

    document.removeEventListener("keydown", _pdfKeyHandler);
    document.addEventListener("keydown", _pdfKeyHandler);

    await _pdfLoadPage(0);
    appendLog(`✔ معاينة جاهزة: ${filename}`, "success");
}

/* ══════════════════════════════════════════════════
   المكتبة الرقمية — سجلات SQLite
   ══════════════════════════════════════════════════ */

async function libraryRefresh() {
    const wrap = document.getElementById("libraryTableWrap");
    if (!wrap) return;

    wrap.innerHTML = '<p style="color:var(--text-secondary);font-size:0.88rem;text-align:center;padding:16px 0"><i class="fa-solid fa-spinner fa-spin"></i> جاري تحميل السجلات...</p>';

    try {
        const records = await eel.archive_list_records()();
        if (!records || records.length === 0) {
            wrap.innerHTML = '<p class="archive-empty"><i class="fa-solid fa-database" style="margin-left:6px;opacity:0.4"></i>المكتبة فارغة — ستظهر هنا السجلات بعد الاستخراج.</p>';
            return;
        }

        const rows = records.map(r => {
            const fname = _escHtml(r.file_path || '');
            // عمود المعرّف: رقم CIN / رقم الملف (مثال: F28373/279)
            const cinVal    = (r.cin || '').trim();
            const parcelVal = (r.parcel_number || '').trim();
            let cinPart    = cinVal  || '—';
            let parcelPart = parcelVal || '—';
            const identifier = `${cinPart}/${parcelPart}`;

            const hasFile = !!r.file_path;
            const previewBtn = hasFile
                ? `<button class="archive-dl-btn archive-preview-btn" onclick="_previewFile('${fname}')" title="معاينة PDF">
                        <i class="fa-solid fa-eye"></i> معاينة
                   </button>`
                : `<button class="archive-dl-btn archive-preview-btn" disabled title="لا يوجد ملف PDF" style="opacity:0.35;cursor:not-allowed">
                        <i class="fa-solid fa-eye"></i> معاينة
                   </button>`;

            const downloadBtn = hasFile
                ? `<button class="archive-dl-btn" onclick="_downloadFile('${fname}')" title="تحميل PDF" style="background:rgba(34,168,99,0.15);border-color:rgba(34,168,99,0.3)">
                        <i class="fa-solid fa-file-arrow-down"></i> تحميل
                   </button>`
                : '';

            return `<tr>
                <td dir="ltr" style="font-family:monospace;font-weight:700;font-size:0.97rem;color:#f87171;letter-spacing:1px">
                    <span title="رقم CIN / رقم الملف">${_escHtml(identifier)}</span>
                </td>
                <td style="font-weight:600">${_escHtml(r.nom || '—')}</td>
                <td>${_escHtml(r.prenom || '—')}</td>
                <td style="color:var(--text-secondary);font-size:0.82rem">${_escHtml(r.date_ajout || '')}</td>
                <td style="white-space:nowrap;text-align:left;display:flex;gap:6px;flex-wrap:wrap;align-items:center">
                    ${previewBtn}
                    ${downloadBtn}
                    <button class="archive-del-btn" onclick="libraryDeleteRecord(${r.id})" title="حذف السجل">
                        <i class="fa-solid fa-trash"></i>
                    </button>
                </td>
            </tr>`;
        }).join("");

        wrap.innerHTML = `
            <table class="archive-table library-table">
                <thead>
                    <tr>
                        <th dir="ltr" style="font-family:monospace;color:#f87171">رقم CIN / رقم الملف</th>
                        <th>NOM</th>
                        <th>PRENOM</th>
                        <th>تاريخ الإضافة</th>
                        <th style="text-align:left">إجراءات</th>
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>`;
    } catch (e) {
        wrap.innerHTML = '<p class="archive-empty" style="color:#e74c3c">خطأ في تحميل المكتبة.</p>';
        appendLog("خطأ في libraryRefresh: " + e, "error");
    }
}

async function libraryDeleteRecord(recordId) {
    if (!confirm("هل تريد حذف هذا السجل من المكتبة نهائياً؟")) return;
    try {
        const result = await eel.archive_delete_record(recordId)();
        if (result.ok) {
            appendLog("✔ تم حذف السجل من المكتبة.", "success");
            await libraryRefresh();
        } else {
            appendLog("فشل الحذف: " + result.message, "error");
        }
    } catch (e) {
        appendLog("خطأ في حذف السجل: " + e, "error");
    }
}

function _escHtml(str) {
    return String(str).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
}
