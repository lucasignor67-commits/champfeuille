// ── Configuration ───────────────────────────────────────────────
const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbyHTLT0-F-UKRHm2FyySe09k0Th5568HkiRJsW0BFTlYnSYboMR6tcYjaj4KQfbmW5XvA/exec';

// ── Code d'accès ─────────────────────────────────────────────────
// Le code est vérifié uniquement par Apps Script : il n'est pas dans le code du site
let accessPin = '';  // code validé, envoyé avec chaque requête
let pinSaisie = '';
let pinBusy   = false;

function syncPinDots() {
  document.querySelectorAll('#pin-dots .pin-dot').forEach((d, i) =>
    d.classList.toggle('filled', i < pinSaisie.length));
}

function pinPress(k) {
  if (pinBusy) return;
  if (k === 'del') pinSaisie = pinSaisie.slice(0, -1);
  else if (pinSaisie.length < 4) pinSaisie += k;
  setPinMsg('');
  syncPinDots();
  if (pinSaisie.length === 4) checkPin();
}

// neutre = true : message d'attente (gris), sinon erreur (rouge)
function setPinMsg(msg, neutre) {
  const el = document.getElementById('pin-error');
  el.textContent = msg;
  el.classList.toggle('text-neutral-500', !!neutre);
  el.classList.toggle('text-red-400', !neutre);
}

async function checkPin() {
  pinBusy = true;
  const pin  = pinSaisie;
  const dots = document.getElementById('pin-dots');
  setPinMsg('Vérification…', true);
  dots.classList.add('animate-pulse');
  let msg;
  try {
    const data = await jsonp(APPS_SCRIPT_URL + '?action=check_pin', { pin, timeout: 25000 });
    if (data.success) msg = '';
    else msg = data.pinInvalide ? 'Code incorrect' : (data.error || 'Erreur, réessayez');
  } catch (e) {
    msg = 'Connexion impossible, réessayez';
  }
  dots.classList.remove('animate-pulse');
  if (!msg) { unlockSite(pin); return; }

  setPinMsg(msg);
  dots.classList.add('pin-wrong');
  setTimeout(() => {
    dots.classList.remove('pin-wrong');
    pinSaisie = '';
    syncPinDots();
    pinBusy = false;
  }, 500);
}

function unlockSite(pin) {
  accessPin = pin;
  pinSaisie = '';
  pinBusy   = false;
  try { sessionStorage.setItem('champ_pin', pin); } catch (e) {}
  syncPinDots();
  setPinMsg('');
  document.getElementById('pin-gate').classList.add('hidden');
  if (typeof chargerEmployes === 'function') chargerEmployes(); // boutons raccourcis du matricule
}

// Réaffiche le digicode (code refusé par le serveur, par ex. après un changement de code)
function lockSite(msg) {
  accessPin = '';
  pinSaisie = '';
  pinBusy   = false;
  try { sessionStorage.removeItem('champ_pin'); } catch (e) {}
  syncPinDots();
  setPinMsg(msg || '');
  document.getElementById('pin-gate').classList.remove('hidden');
}

// ── État ─────────────────────────────────────────────────────────
let state = { prenom: '', nom: '', matricule: '', duree: 0, tarif: 'normal', paiement: 'Facture', rid: newRid() };

// Identifiant unique du contrat : conservé d'un essai à l'autre pour la déduplication côté Apps Script
function newRid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// ── Navigation ───────────────────────────────────────────────────
function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
  if (window.lucide) lucide.createIcons();
}

function goTo(id) {
  hideError('error-identite');
  hideError('error-matricule');
  showScreen(id);
}

function startContract() {
  document.getElementById('prenom-input').value = '';
  document.getElementById('nom-input').value = '';
  document.getElementById('matricule-input').value = '';
  state = { prenom: '', nom: '', matricule: '', duree: 0, tarif: 'normal', paiement: 'Facture', rid: newRid() };
  syncTarifUI();
  syncPaiementUI();
  if (typeof chargerEmployes === 'function') chargerEmployes();
  showScreen('screen-identite');
  setTimeout(() => document.getElementById('nom-input').focus(), 100);
}

function restart() {
  showScreen('screen-home');
}

// ── Étape 1 : Identité ────────────────────────────────────────────
function submitIdentite() {
  const prenom = document.getElementById('prenom-input').value.trim();
  const nom    = document.getElementById('nom-input').value.trim();

  if (!prenom || !nom) {
    showError('error-identite', 'Veuillez renseigner le prénom et le nom.');
    return;
  }

  state.prenom = capitalize(prenom);
  state.nom    = capitalize(nom);
  hideError('error-identite');
  showScreen('screen-matricule');
  setTimeout(() => document.getElementById('matricule-input').focus(), 100);
}

// ── Étape 2 : Matricule ──────────────────────────────────────────
function submitMatricule() {
  const raw = document.getElementById('matricule-input').value.trim().toUpperCase();

  if (!raw) {
    showError('error-matricule', 'Veuillez saisir le matricule.');
    return;
  }

  state.matricule = raw;
  hideError('error-matricule');
  updateDureePrices();
  showScreen('screen-duree');
}

// ── Étape 3 : Durée ──────────────────────────────────────────────
function submitDuree(heures) {
  state.duree = heures;
  sendToSheets();
}

// ── Envoi ────────────────────────────────────────────────────────
let _sending = false; // guard anti double-tap

async function sendToSheets() {
  if (_sending) return;
  _sending = true;
  const prixUnit   = getPrixUnit();
  const now        = new Date();
  const date       = formatDate(now);
  const heureDebut = formatTime(now);
  const heureFin   = formatTime(new Date(now.getTime() + state.duree * 3600000));
  const temps      = state.duree + 'h';
  const prix       = state.duree * prixUnit;

  showSpinner(true, 'Enregistrement…');

  if (!APPS_SCRIPT_URL || APPS_SCRIPT_URL === 'VOTRE_URL_ICI') {
    setTimeout(() => {
      showSpinner(false);
      showSuccess(date, heureDebut, heureFin, temps, prix);
    }, 600);
    return;
  }

  const params = new URLSearchParams({
    prenom:      state.prenom,
    nom:         state.nom,
    matricule:   state.matricule,
    heure_debut: heureDebut,
    heure_fin:   heureFin,
    temps,
    prix,
    paiement:    state.paiement,
    statut:      'Fin',
    rid:         state.rid,
  });

  if (!navigator.onLine) {
    showSpinner(false);
    showError('error-matricule', 'Pas de connexion Internet. Vérifiez votre réseau.');
    showScreen('screen-matricule');
    _sending = false;
    return;
  }

  let erreur = '';
  try {
    // Apps Script cold start peut prendre 15-20s
    const data = await jsonp(`${APPS_SCRIPT_URL}?${params.toString()}`, { timeout: 25000 });
    if (!data.success) erreur = data.pinInvalide ? 'Code refusé : contrat non enregistré, réessayez.' : (data.error || 'Enregistrement refusé.');
  } catch (err) {
    console.warn('[CHAMP] Envoi échoué :', err.message);
    erreur = 'Connexion impossible. Vérifiez votre réseau et réessayez.';
  }
  _sending = false;

  if (erreur) {
    showSpinner(false);
    showError('error-matricule', erreur);
    showScreen('screen-matricule');
    return;
  }
  invalidateFrontendCache();
  showSuccess(date, heureDebut, heureFin, temps, prix);
}

// ── Succès ───────────────────────────────────────────────────────
function showSuccess(date, heureDebut, heureFin, temps, prix) {
  showSpinner(false);

  const prixFmt = prix.toLocaleString('fr-FR') + ' $';

  const row = (label, val, accent = false) =>
    `<div class="flex items-center justify-between px-3.5 py-2.5">
       <span class="text-xs text-neutral-500 font-medium">${label}</span>
       <span class="text-xs font-semibold ${accent ? 'text-emerald-400' : 'text-neutral-200'}">${val}</span>
     </div>`;

  document.getElementById('success-details').innerHTML =
    row('Client',  `${state.prenom} ${state.nom}`) +
    row('Matricule', state.matricule) +
    row('Date',    date) +
    row('Horaire', `${heureDebut} → ${heureFin}`) +
    row('Durée',   temps) +
    row('Paiement', state.paiement) +
    `<div class="flex items-center justify-between px-3.5 py-3 bg-emerald-500/5 border-t border-emerald-500/10">
       <span class="text-xs text-neutral-400 font-semibold">Montant</span>
       <span class="text-sm font-bold text-emerald-400">${prixFmt}</span>
     </div>`;

  showScreen('screen-success');
}

// ── Paiement ─────────────────────────────────────────────────────
function togglePaiement() {
  state.paiement = (state.paiement === 'Feuille') ? 'Facture' : 'Feuille';
  syncPaiementUI();
}

function syncPaiementUI() {
  const btn   = document.getElementById('toggle-paiement');
  const thumb = document.getElementById('paiement-thumb');
  const label = document.getElementById('paiement-label');
  if (!btn) return;
  const isFeuille = state.paiement === 'Feuille';
  btn.setAttribute('aria-checked', String(isFeuille));
  if (isFeuille) {
    btn.style.backgroundColor = '#22c55e';
    btn.style.borderColor     = '#4ade80';
    thumb.style.backgroundColor = '#fff';
    thumb.style.transform       = 'translateX(16px)';
    if (label) label.textContent = 'Paiement en feuille';
  } else {
    btn.style.backgroundColor = '';
    btn.style.borderColor     = '';
    thumb.style.backgroundColor = '';
    thumb.style.transform       = '';
    if (label) label.textContent = 'Par défaut : Facture';
  }
}

// ── Tarifs ───────────────────────────────────────────────────────
function getPrixUnit() {
  if (['gouv', 'patron'].includes(state.tarif)) return 0;
  if (state.tarif === 'isla') return Math.round(25000 * 0.5); // 12 500
  if (state.tarif === 'employe') return Math.round(25000 * 0.85); // 21 250
  return 25000;
}

function setTarif(tarif) {
  state.tarif = (state.tarif === tarif) ? 'normal' : tarif;
  syncTarifUI();
}

function syncTarifUI() {
  ['isla', 'gouv', 'patron', 'employe'].forEach(t => {
    const btn = document.getElementById('tarif-' + t);
    if (!btn) return;
    const active = state.tarif === t;
    btn.style.borderColor     = active ? 'rgba(52,211,153,0.6)' : '';
    btn.style.backgroundColor = active ? 'rgba(52,211,153,0.05)' : '';
  });
}

function updateDureePrices() {
  const prixUnit = getPrixUnit();
  document.querySelectorAll('[data-dur-h]').forEach(el => {
    const h = parseInt(el.dataset.durH);
    el.textContent = prixUnit === 0 ? 'GRATUIT' : (h * prixUnit).toLocaleString('fr-FR') + ' $';
  });
  const label = document.getElementById('dur-label-prix');
  if (label) {
    if (prixUnit === 0) label.textContent = 'Accès gratuit';
    else if (state.tarif === 'isla') label.textContent = prixUnit.toLocaleString('fr-FR') + ' $ / heure (−50 %)';
    else if (state.tarif === 'employe') label.textContent = prixUnit.toLocaleString('fr-FR') + ' $ / heure (−15 %)';
    else label.textContent = prixUnit.toLocaleString('fr-FR') + ' $ par heure';
  }
}



// ── Helpers ──────────────────────────────────────────────────────
function showError(id, msg) {
  const el   = document.getElementById(id);
  const span = document.getElementById(id + '-text');
  if (span) span.textContent = msg;
  else el.textContent = msg;
  el.classList.remove('hidden');
}

function hideError(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('hidden');
}

function showSpinner(visible, text) {
  document.getElementById('spinner').classList.toggle('hidden', !visible);
  const el = document.getElementById('spinner-text');
  if (el && text) el.textContent = text;
}

function formatDate(d) {
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function formatTime(d) {
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  return h + 'h' + m;
}

function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

// ── Touches Entrée ───────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  // Code déjà saisi dans cet onglet : revérifié par le serveur sans le redemander
  let saved = '';
  try { saved = sessionStorage.getItem('champ_pin') || ''; } catch (e) {}
  if (/^[0-9]{4}$/.test(saved)) {
    pinSaisie = saved;
    syncPinDots();
    checkPin();
  }

  // Clavier physique sur le digicode
  document.addEventListener('keydown', e => {
    if (document.getElementById('pin-gate').classList.contains('hidden')) return;
    if (/^[0-9]$/.test(e.key)) pinPress(e.key);
    else if (e.key === 'Backspace') pinPress('del');
    else return;
    e.preventDefault();
  });

  document.getElementById('nom-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('prenom-input').focus();
  });
  document.getElementById('prenom-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') submitIdentite();
  });
  document.getElementById('matricule-input').addEventListener('keydown', e => {
    if (e.key === 'Enter') submitMatricule();
  });
});
