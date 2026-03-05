const VAPI_PUBLIC_KEY = '2d9b60d8-4e21-4413-bf1c-76c252357271';
const VAPI_PRIVATE_KEY = '27388789-c1a0-4cfd-9adb-d6c0d95c1b06';
const TWILIO_PHONE_NUMBER_ID = 'b890a5a5-9275-4ba7-9d7a-18b62c1cf254';
const OFFLINE_PHONE_NUMBER_ID = '65fb8dfe-4105-407d-a501-232a3a7ddd39';
const DEFAULT_GEMINI_KEY = 'AIzaSyBENxi9ifd_2ICliJwxUTdz1KvXveGBvRo';

let vapi;
const haptic = () => navigator.vibrate?.(40);

document.addEventListener('click', (e) => {
    if (e.target.closest('button,a,.tap')) haptic();
});

function getSettings() {
    return {
        name: localStorage.getItem('ks_name') || 'Farmer',
        phone: localStorage.getItem('ks_phone') || '',
        geminiKey: localStorage.getItem('ks_gemini_key') || DEFAULT_GEMINI_KEY,
        language: localStorage.getItem('ks_language') || 'en'
    };
}

function saveSettings({ name, phone, geminiKey, language }) {
    if (name !== undefined) localStorage.setItem('ks_name', name);
    if (phone !== undefined) localStorage.setItem('ks_phone', phone);
    if (geminiKey !== undefined) localStorage.setItem('ks_gemini_key', geminiKey);
    if (language !== undefined) {
        localStorage.setItem('ks_language', language);
        document.cookie = `googtrans=/en/${language}; path=/`;
        document.cookie = `googtrans=/en/${language}; domain=${location.hostname}; path=/`;
    }
}

// Google Translate Initialization
function initTranslation() {
    const lang = getSettings().language;
    if (lang === 'en') {
        document.cookie = `googtrans=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;`;
        document.cookie = `googtrans=; expires=Thu, 01 Jan 1970 00:00:00 UTC; domain=${location.hostname}; path=/;`;
        return;
    }

    window.googleTranslateElementInit = () => {
        new google.translate.TranslateElement({
            pageLanguage: 'en',
            includedLanguages: lang,
            autoDisplay: false
        }, 'google_translate_element');
    };

    const script = document.createElement('script');
    script.src = '//translate.google.com/translate_a/element.js?cb=googleTranslateElementInit';
    document.head.appendChild(script);
}

// Ensure translation runs on load
document.addEventListener('DOMContentLoaded', initTranslation);

function bindNav() {
    let path = location.pathname.split('/').pop();
    if (!path || path === '') path = 'index.html';
    document.querySelectorAll('.nav-btn').forEach(a => {
        if (a.getAttribute('href') === path) a.classList.add('active');
    });
}

async function triggerOfflineCall(context = 'Farmer requested offline help') {
    const { phone } = getSettings();
    if (!phone) return { error: 'Please add your phone number in Settings first.' };
    try {
        const res = await fetch('https://api.vapi.ai/call', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${VAPI_PRIVATE_KEY}` },
            body: JSON.stringify({
                phoneNumberId: OFFLINE_PHONE_NUMBER_ID,
                customer: { number: phone },
                assistantId: 'baa9cc3b-7acd-4e83-a201-91fed268881d'
            })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || 'Error triggering call');
        return data;
    } catch (e) { return { error: e.message }; }
}

async function runGeminiDiagnosis(base64DataUrl) {
    const key = getSettings().geminiKey;
    const prompt = `You are a strict Indian crop pathologist. FIRST, analyze if the image is actually a crop/plant. If it is NOT a crop, or you cannot confidently identify the issue, you MUST set "unidentified": true and leave other fields empty. 
  Only if you are confident, return STRICT JSON in this exact format: {"disease":"Name of disease","status":"Healthy" or "Diseased","severity_stars":Integer from 1 to 5,"natural_solution":"Short organic solution","scientific_solution":"Short chemical solution","suggested_products":["Brand 1", "Brand 2"],"unidentified":false}. 
  Keep solutions EXTREMELY short (1-2 sentences maximum). Do not guess. Do not output markdown. 
  IMPORTANT: Translate all strings into language code: ${getSettings().language}`;

    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${key}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: 'image/jpeg', data: base64DataUrl.split(',')[1] } }] }]
        })
    });

    const data = await res.json();
    const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    return JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] || '{}');
}

async function sendGeminiChat(messages) {
    const key = getSettings().geminiKey;
    if (!key) throw new Error('Add Gemini API Key in Settings first.');
    const lang = getSettings().language;

    // Inject language instruction into the latest message
    const msgs = [...messages];
    if (msgs.length > 0) {
        msgs[msgs.length - 1].parts[0].text += `\n\n(IMPORTANT: Respond in language code: ${lang}. Keep your answer VERY SHORT and clear. No long paragraphs.)`;
    }

    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${key}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: msgs })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || 'Chat request failed');
    return data?.candidates?.[0]?.content?.parts?.[0]?.text || 'No response';
}

function ensureVapi() { if (!vapi) vapi = new Vapi(VAPI_PUBLIC_KEY); }

async function generateRoadmap(soilType, prevCrop, nextCrop, soilImageBase64) {
    const key = getSettings().geminiKey;
    const lang = getSettings().language;
    if (!key) throw new Error('Add Gemini API Key in Settings first.');

    const prompt = `You are an expert Indian agriculturist and financial advisor. 
  The farmer has ${soilType} soil. 
  Previously they planted: ${prevCrop}. 
  Now they plan to plant: ${nextCrop}.
  
  Provide a JSON response EXACTLY in this format, NO markdown, NO backticks:
  {
    "analysis": "A brief 2-sentence analysis on whether this crop transition is profitable or a loss, considering the soil and previous crop.",
    "roadmap": [
      {"title": "Step 1", "desc": "Very short actionable advice (1 sentence max)"},
      {"title": "Step 2", "desc": "Very short actionable advice (1 sentence max)"},
      {"title": "Step 3", "desc": "Very short actionable advice (1 sentence max)"}
    ],
    "natural_cost": "₹X,XXX",
    "chemical_cost": "₹Y,YYY",
    "estimated_profit": "₹Z,ZZZ"
  }
  
  The costs and estimated profit must be realistic estimates in Indian Rupees (INR) for 1 acre of land over a standard season. Variant 1 (natural_cost) is 100% natural/organic farming. Variant 2 (chemical_cost) is standard synthetic fertilizer farming.
  Ensure valid JSON format.
  IMPORTANT: Translate all JSON string values into language code: ${lang}, except for the JSON keys which must remain in English exactly as shown.`;

    const requestBody = {
        contents: [{ parts: [{ text: prompt }] }]
    };

    if (soilImageBase64) {
        requestBody.contents[0].parts.push({
            inline_data: { mime_type: 'image/jpeg', data: soilImageBase64.split(',')[1] }
        });
    }

    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${key}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody)
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data?.error?.message || 'Failed to generate roadmap');

    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    // Extract JSON from potential markdown blocks or text
    const match = rawText.match(/\{[\s\S]*\}/);
    if (!match) throw new Error('Invalid response format from AI');

    return JSON.parse(match[0]);
}

async function startVoiceAssistant() {
    ensureVapi();
    return vapi.start('baa9cc3b-7acd-4e83-a201-91fed268881d');
}
async function stopVoiceAssistant() { if (vapi) return vapi.stop(); }

function showLoader(btnId) {
    const btn = document.getElementById(btnId);
    if (!btn) return;
    btn.dataset.originalHtml = btn.innerHTML;
    btn.innerHTML = `<span class="spinner inline-block w-4 h-4 border-2 border-slate-900 border-t-transparent rounded-full animate-spin"></span>`;
    btn.disabled = true;
}
function hideLoader(btnId) {
    const btn = document.getElementById(btnId);
    if (!btn || !btn.dataset.originalHtml) return;
    btn.innerHTML = btn.dataset.originalHtml;
    btn.disabled = false;
}

// Function to clean markdown before speaking
function stripMarkdown(text) {
    return text.replace(/[*_~`#>-]/g, '').trim();
}

window.KS = { getSettings, saveSettings, bindNav, triggerOfflineCall, runGeminiDiagnosis, sendGeminiChat, generateRoadmap, ensureVapi, startVoiceAssistant, stopVoiceAssistant, haptic, TWILIO_PHONE_NUMBER_ID, OFFLINE_PHONE_NUMBER_ID, showLoader, hideLoader, stripMarkdown };
