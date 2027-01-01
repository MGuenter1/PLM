/** Klasse und Bereich, mit denen diese Person zuletzt ein Teil angelegt hat */
export const LAST = 'plm.anlegen';
export const lastChoice = (): { classKey?: string; areaId?: number } => { try { return JSON.parse(localStorage.getItem(LAST) ?? '{}') as object; } catch { return {}; } };
