/**
 * analytics.js — reusable GA4 + optional Supabase event tracking.
 * ────────────────────────────────────────────────────────────────
 * `trackEvent` is a thin, safe wrapper around gtag: it no-ops when GA
 * hasn't loaded (missing measurement ID, ad blocker, SSR) instead of
 * throwing. Never pass PII (emails, usernames, tokens) to GA4 params.
 */
import { supabase, hasSupabaseConfig } from './supabase.js';

const ATTR_STORAGE_KEY = 'ipb_traffic_attribution_v1';

export function getTrafficAttribution() {
  if (typeof window === 'undefined') {
    return { referrer: '', utm_source: '', utm_medium: '', utm_campaign: '' };
  }

  try {
    const existingRaw = sessionStorage.getItem(ATTR_STORAGE_KEY);
    if (existingRaw) {
      return JSON.parse(existingRaw);
    }

    const params = new URLSearchParams(window.location.search);
    const referrer = document.referrer || '';
    let referrerHost = '(direct)';
    if (referrer) {
      try {
        referrerHost = new URL(referrer).hostname || referrer;
      } catch {
        referrerHost = referrer;
      }
    }

    const attr = {
      referrer: referrerHost,
      referrer_full: referrer,
      utm_source: params.get('utm_source') || '',
      utm_medium: params.get('utm_medium') || '',
      utm_campaign: params.get('utm_campaign') || '',
      landing_path: window.location.pathname,
    };

    sessionStorage.setItem(ATTR_STORAGE_KEY, JSON.stringify(attr));
    return attr;
  } catch {
    return { referrer: '(direct)', utm_source: '', utm_medium: '', utm_campaign: '' };
  }
}

export function trackEvent(name, params = {}) {
  if (typeof window === 'undefined' || typeof window.gtag !== 'function') return;
  window.gtag('event', name, params);
}

export function trackSearchPerformed(query) {
  trackEvent('search_performed', { search_term: query });
}

export function trackInterviewQuestionOpened(topic, questionId) {
  trackEvent('interview_question_opened', { topic, question_id: questionId });
}

export function trackDsaProblemOpened(problemId, difficulty) {
  trackEvent('dsa_problem_opened', { problem_id: problemId, difficulty });
}

export function trackCodeCopied(context) {
  trackEvent('code_copied', { context });
}

export function trackPlaygroundUsed(language) {
  trackEvent('playground_used', { language });
}

export function trackQuizStarted(category) {
  trackEvent('quiz_started', { category });
}

export function trackQuizCompleted(category, score, total) {
  trackEvent('quiz_completed', { category, score, total });
}

export function trackExternalLinkClicked(url) {
  trackEvent('external_link_clicked', { link_url: url });
}

export function trackPdfViewed(note, source = 'viewer') {
  if (!note) return;
  const attr = getTrafficAttribution();
  trackEvent('pdf_note_viewed', {
    note_id: note.id,
    note_title: note.title,
    note_category: note.category,
    file_name: note.fileName || '',
    view_source: source,
    traffic_referrer: attr.referrer || '(direct)',
    utm_source: attr.utm_source || undefined,
    utm_medium: attr.utm_medium || undefined,
  });
}

export function trackPdfDownloaded(note, source = 'card') {
  if (!note) return;
  const attr = getTrafficAttribution();

  // Standard GA4 file_download event (non-PII)
  trackEvent('file_download', {
    file_name: note.fileName || note.id,
    file_extension: 'pdf',
    link_url: note.url,
    note_id: note.id,
    note_title: note.title,
    note_category: note.category,
    download_source: source,
    traffic_referrer: attr.referrer || '(direct)',
    utm_source: attr.utm_source || undefined,
    utm_medium: attr.utm_medium || undefined,
    utm_campaign: attr.utm_campaign || undefined,
  });

  // Optional Supabase per-user download audit log (fires asynchronously, never blocks download)
  if (hasSupabaseConfig && typeof window !== 'undefined') {
    (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const user = data?.session?.user || null;
        await supabase.from('pdf_downloads').insert({
          user_id: user?.id || null,
          user_email: user?.email || null,
          user_name: user?.user_metadata?.full_name || user?.user_metadata?.user_name || null,
          note_id: note.id,
          note_title: note.title,
          note_category: note.category,
          file_name: note.fileName || `${note.id}.pdf`,
          download_source: source,
          referrer: attr.referrer_full || attr.referrer || '(direct)',
          utm_source: attr.utm_source || null,
          utm_medium: attr.utm_medium || null,
          utm_campaign: attr.utm_campaign || null,
          page_path: window.location.pathname,
        });
      } catch {
        // Silently ignore if pdf_downloads table is not yet created or network blocks it
      }
    })();
  }
}
