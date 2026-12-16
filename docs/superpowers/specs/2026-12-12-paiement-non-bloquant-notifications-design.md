# Paiement non bloquant, billet « en cours » et notifications — design

**Date :** 2026-12-12
**Statut :** décisions tranchées (§12), textes SMS choisis (§7.5). Rien n'est implémenté.
**Repos :** back `/Users/user/vybe` (NestJS), front `/Users/user/vybeFrontend` (React/Vite).
**Origine :** analyse des délais de paiement Araka v1 en production (lecture seule de la base, logs `PaymentProviderLog`).

---

## 1. Problème

Le paiement Mobile Money paraît lent. L'acheteur reste bloqué sur un écran d'attente avec un compteur, sans savoir s'il peut partir.

Ce que montrent les transactions Araka v1 (depuis le 26/11) :

| Étape | Durée observée | Responsable |
|---|---|---|
| Création de la commande + envoi à Araka | 4 à 6 s (une fois 13 s) | Vybe + Araka |
| Attente de la validation (PIN, opérateur) | 60 à 85 s | Acheteur, opérateur, Araka |
| Détection de la validation par Vybe (suivi toutes les ~3 s) | ≤ 3,6 s | Vybe |
| Webhook Araka | 14 à 28 s **après** la validation | Araka |
| Réponse finale la plus lente (refus) | 3,6 min | Araka |

**Conclusion :** le backend n'est pas la cause de la lenteur. On ne peut pas raccourcir le temps de validation, mais on peut **arrêter de faire attendre l'acheteur** et le **prévenir** quand c'est fini.

## 2. Objectifs

1. L'acheteur peut quitter l'écran d'attente à tout moment sans perdre son achat.
2. *Mes billets* montre l'achat en cours (sans QR code), puis le vrai billet dès la confirmation.
3. L'acheteur est prévenu **par SMS ou e-mail** du résultat, même s'il a fermé l'appli.
4. Les places d'un paiement abandonné sont rendues plus vite (10 à 15 min au lieu de 25 à 35).
5. Aucun QR code n'existe tant que le paiement n'est pas confirmé (inchangé).
6. Aucun double débit possible en cas de double clic ou de nouvelle tentative.

## 3. Hors périmètre

- **Notifications push web** (service worker + VAPID) : plus tard, en bonus.
- **Centre de notifications dans l'appli** (`NotificationsService`) pour les paiements : pas demandé. Seuls le SMS et l'e-mail servent de canal.
- **Remboursement automatique** : il n'existe pas d'API Araka connue. Les remboursements se font à la main (voir §9).
- **Renouvellement anticipé de la clé Araka** (gain d'environ 1 s) et **vérification du plan Render** (mise en veille) : recommandés, mais non décidés. À traiter à part.

---

## 4. Délai de libération des places (décidé)

| Réglage | Avant | Après |
|---|---|---|
| `PAYMENT_PENDING_TTL_MINUTES` (env Render) | 25 | **10** |
| Fréquence du reaper (`payments.cleanup.ts`) | `EVERY_10_MINUTES` | **`EVERY_5_MINUTES`** |
| Libération effective des places | 25 à 35 min | **10 à 15 min** |

- **Code :** `@Cron(CronExpression.EVERY_5_MINUTES)`. Le défaut de `PAYMENT_PENDING_TTL_MINUTES` dans `src/common/constants.ts` passe de 25 à **10**, pour que code, doc et prod disent la même chose.
- **Render :** `PAYMENT_PENDING_TTL_MINUTES=10`. Samuel saisit la valeur lui-même, jamais dans le code.
- **Doc :** mettre à jour la mention « défaut `25` » dans `CLAUDE.md` et le commentaire « jusqu'à 25 min » de `Order.service.ts` (`getPaymentStatus`).
- **Comportement inchangé :** avant d'expirer une commande, le reaper redemande le statut à Araka. Un paiement validé avant ce dernier contrôle est honoré.
- **Risque accepté :** l'acheteur valide **après** le dernier contrôle, et sa catégorie limitée a été entièrement revendue entre-temps. La commande passe alors en `REVIEW` : il a payé mais n'a pas de billet, et on le rembourse à la main (§9). Ce cas n'a jamais été observé (0 `REVIEW` en base).
- **Question en attente chez Araka :** combien de temps une demande de PIN reste valable chez l'opérateur. Si c'est moins de 10 min, le risque ci-dessus disparaît en pratique.

---

## 5. Correctif préalable : l'anti-double-paiement a disparu de `main` (bloquant)

**Constat :** le commit `637d864` (« I1 — idempotence de POST /order », branche `feat/araka-provider`) n'a jamais été fusionné dans `main`.
- `main` a bien la table `CheckoutRequest` et sa migration (`20260928120000_checkout_request_idempotency`).
- En revanche, `Order.service.ts` et `CreateOrder.controller.ts` **ignorent l'en-tête `Idempotency-Key`**.
- Le front envoie pourtant cet en-tête à chaque commande (`tickets.service.ts`).

**Conséquence :** un double clic sur « Payer », ou un renvoi réseau, crée **deux commandes, deux réservations de stock et deux demandes de PIN**. Si l'acheteur valide les deux, il est débité deux fois.

**À faire :** réintégrer la logique I1 dans `main` à partir de `637d864` (avec la purge de `CheckoutRequest` après 24 h dans le reaper), puis rejouer ses tests. Il faut le faire **avant** le bouton « Réessayer » du §6.3.

---

## 6. Parcours d'écrans (décidé : billet « en cours » sans QR code)

### 6.1 Écran « Valide avec ton code PIN » (remplace l'écran d'attente actuel de `Buy.tsx`)

- **S'affiche dès le clic sur « Payer »**, sans attendre la réponse du serveur. Ça masque les 4 à 6 s de création de la commande.
  - Si la création échoue (stock insuffisant, opérateur refusé, erreur 502), on revient à l'étape paiement avec le message d'erreur, comme aujourd'hui.
- **Contenu :**
  - consigne propre à l'opérateur choisi (M-Pesa, Orange Money, Airtel) ;
  - au bout d'environ 20 s, un message « Pas reçu la demande ? » qui renvoie vers le menu de l'opérateur. **Les codes USSD sont à obtenir auprès d'Araka, à ne pas inventer** ;
  - plus de compteur de secondes (le compteur `mm:ss` ajouté par la PR #45 est retiré ; l'animation du téléphone et les 3 étapes de suivi de cette PR sont conservées).
- **Bouton « Continuer » visible dès le début**, avec le texte « Tu peux fermer cette page, ton billet arrivera dans *Mes billets* ». Il mène à `/tickets`.
- **Suivi du statut :** inchangé, toutes les 3 s.
  - `PAID` : écran de succès actuel « Paiement réussi 🎉 » avec le bouton « Voir les tickets », sans redirection automatique (PR #43, inchangé).
  - `FAILED` / `EXPIRED` : message d'échec (§6.3) et bouton « Réessayer ».
  - `REVIEW` : « Paiement reçu, vérification en cours » et lien vers le support.
- **Au bout de 3 min sans réponse** (`POLL_TIMEOUT_MS`, inchangé) : « Toujours en attente de confirmation. Tu peux fermer cette page, on te préviendra par SMS ou e-mail. » Le bouton « Vérifier maintenant » est conservé.
- **Interdit à l'écran tant que le serveur n'a pas tranché :** « expiré », « annulé », « aucun montant débité ».

### 6.2 *Mes billets* : la carte « En cours »

Une nouvelle route `GET /me/checkouts` (détail en §8.3) renvoie une carte par checkout (`paymentRef`) non payé :

| Statut serveur | Carte | QR code | Action |
|---|---|---|---|
| `PENDING` | « Paiement en cours », grisée, bordure pointillée | Cadenas « QR après confirmation » | — |
| `PAID` | Le vrai billet (affichage actuel) | Oui | — |
| `FAILED` | « Paiement non abouti » | Non | **Réessayer** |
| `EXPIRED` | « Paiement non confirmé à temps » | Non | **Réessayer** |
| `REVIEW` | « Paiement reçu, vérification en cours » | Non | **Contacter le support** |

- **Mise à jour automatique :** tant qu'une carte est `PENDING`, *Mes billets* interroge `GET /order/:paymentRef/status` toutes les 3 s (même hook que l'écran d'attente).
  - **Il faut appeler cet endpoint précis**, pas seulement recharger `/me/tickets` : c'est lui qui redemande le statut à Araka. Sans lui, un acheteur qui a quitté l'écran d'attente dépendrait du webhook (90 s environ), voire du reaper s'il n'y a pas de webhook.
  - Le suivi s'arrête quand toutes les cartes ont un statut final, ou quand l'onglet est en arrière-plan.
- **Durée de vie des cartes :** les cartes `FAILED` / `EXPIRED` restent visibles **24 h**, puis disparaissent (même règle que les réservations annulées). La carte `REVIEW` reste visible jusqu'à résolution.
- **Paiement tardif :** une carte `EXPIRED` peut redevenir un billet `PAID` si Araka confirme le paiement plus tard et qu'il reste des places. L'affichage suit simplement le statut serveur.

### 6.3 « Réessayer »

- **Possible uniquement depuis `FAILED` ou `EXPIRED`, jamais depuis `PENDING`.**
  - **Pourquoi :** une demande de PIN déjà envoyée ne peut pas être annulée chez Araka. Relancer pendant qu'elle est en cours permettrait de valider les deux, donc d'être débité deux fois.
  - Ce choix **remplace** la ligne « à 5 min, proposer de réessayer avec une nouvelle référence » du tableau initial. Grâce au §4, une commande `PENDING` a de toute façon un statut final au bout de 15 min au plus.
- Depuis l'écran d'attente, le bouton revient à l'étape paiement : panier, opérateur et numéro sont toujours en mémoire.
- Depuis *Mes billets*, il rouvre l'achat **avec le panier pré-rempli** (`?items=catId:qty,...`). L'opérateur et le numéro sont à ressaisir, car le numéro Mobile Money n'est pas conservé côté serveur.
- Dans les deux cas, ça crée une **nouvelle** commande avec une nouvelle clé `Idempotency-Key`.
  - Le stock est vérifié de nouveau. S'il n'y en a plus, l'erreur « Stock insuffisant » s'affiche normalement.
- Si l'événement n'est plus en vente (date limite dépassée), le bouton est masqué.

---

## 7. Notifications (décidé : SMS ou e-mail, via Twilio et SendGrid)

### 7.1 Quand notifier l'acheteur

| Déclencheur | Notification | Remarque |
|---|---|---|
| Checkout passé à `PAID` (y compris un paiement tardif après `EXPIRED`) | **N1 · Billet prêt** | Peu importe qui a confirmé : suivi du front, webhook ou reaper |
| Checkout passé à `FAILED` (refus Araka) | **N2 · Paiement non abouti** | Pas d'envoi si la commande était déjà `EXPIRED` : l'acheteur a déjà reçu N3. On le détecte par une ligne `PaymentNotification` de type `EXPIRED` déjà présente pour ce `paymentRef` |
| Checkout passé à `EXPIRED` (reaper) | **N3 · Paiement non confirmé à temps** | Le texte doit laisser possible une confirmation tardive |
| Checkout passé à `REVIEW` | **N4 · Paiement reçu, vérification en cours** | Plus l'alerte équipe (§7.4) |
| Échec de l'envoi de la demande à Araka (erreur 502 à la commande) | **Aucune** | L'acheteur voit l'erreur à l'écran à ce moment-là |

### 7.2 Canal

- **Un seul message par événement et par acheteur**, envoyé à l'identifiant de son compte (`User.email` / `User.phone`). Le numéro Mobile Money saisi au paiement n'est pas conservé et n'est pas utilisé.
- Compte avec **seulement un téléphone** : SMS (Twilio, `SmsService`). Compte avec **seulement un e-mail** (dont les comptes Google) : e-mail (SendGrid, `MailService`).
- Compte avec **les deux** : **SMS** (décision D1). L'e-mail ne sert donc qu'aux comptes sans téléphone.
- Compte supprimé (`isValid = false`) : aucun envoi.

### 7.3 Garanties techniques

- **Envoi unique.** Plusieurs chemins peuvent résoudre le même paiement en parallèle (suivi du front, webhook, reaper).
  - Une nouvelle table `PaymentNotification` a une contrainte d'unicité `(paymentRef, kind)`.
  - On **insère d'abord la ligne, puis on envoie**. Si la ligne existe déjà (conflit d'unicité), on n'envoie rien.
  - La ligne enregistre aussi le canal, le résultat (`SENT` / `FAILED`) et l'erreur éventuelle, pour le suivi.
- **Après validation en base, jamais dedans.** L'envoi se fait après le `$transaction` de `fulfill()` / `fail()` / `expire()` et ne passe pas d'appel réseau dans une transaction.
  - Un échec Twilio ou SendGrid est **journalisé** mais n'annule **jamais** le paiement ni l'émission des billets.
  - Pas de nouvel essai automatique en V1 : le billet reste visible dans *Mes billets*.
- **Un message par checkout**, pas par commande. Un panier de 2 catégories donne un seul SMS.
- **Point d'accroche :** `PaymentsService.resolvePayment` connaît l'issue (`PAID` / `FAILED` / `EXPIRED` / `REVIEW`). Un service dédié, `PaymentNotifier` (module `payments`), est appelé à la fin de `resolvePayment` avec `paymentRef` et l'issue. La compensation de `createOrder` (échec à l'envoi) ne l'appelle pas.
  - **Attention à `fulfill()`** : il peut renvoyer `REVIEW` pour une seule commande d'un panier. Dans ce cas, on envoie N4, pas N1.
- **E-mail :** une nouvelle méthode `MailService.sendPaymentNotification(...)`, qui reprend le design HTML des e-mails existants.
- **SMS :** `SmsService.sendOtp(to, message)` envoie déjà un texte libre. Il suffit de l'exposer sous un nom générique (par ex. `sendText`) sans changer son comportement.

### 7.4 Alerte équipe sur `REVIEW`

- Un e-mail à `VYBE_TEAM_EMAIL` (repli sur `SENDGRID_FROM_EMAIL`, comme pour la modération), avec : `paymentRef`, la référence Araka (`providerTxnId`), le montant et la devise, l'acheteur (id + identifiant), l'événement et la catégorie, et la raison (montant divergent ou stock repris).
- Même garantie d'envoi unique (kind `REVIEW_TEAM`).

### 7.5 Textes des messages (choisis par Samuel le 2026-12-13)

**Tutoiement partout** (décision D4), y compris pour harmoniser l'écran d'attente actuel (« Validez… votre téléphone »).

**SMS (textes définitifs, sans accents, volontairement) :**

| Id | Texte SMS |
|---|---|
| N1 | `Vybe : paiement confirme ! Tes {n} billet(s) pour {event} sont dans Mes billets : {lien}` |
| N2 | `Vybe : ton paiement pour {event} n'a pas abouti. Reessaie depuis Mes billets. Si tu as ete debite, contacte-nous : {contact}` |
| N3 | `Vybe : paiement pour {event} non confirme a temps. Si tu l'as valide, ton billet arrivera dans Mes billets. Sinon, reessaie : {lien}` |
| N4 | `Vybe : paiement recu pour {event}, verification en cours. Ton argent n'est pas perdu.` |

**Variables :**
- `{n}` : nombre total de billets du checkout.
- `{event}` : titre de l'événement, **coupé à 30 caractères** (avec « … » remplacé par « ... » pour rester sans accents), et **sans accents** (translittération é→e, à→a, etc.) pour que le SMS reste en GSM-7.
- `{lien}` : `<URL publique du front>/tickets`. **Nouvelle variable d'env `APP_PUBLIC_URL`** (URL unique du front). On ne réutilise pas `FRONTEND_URLS`, qui est une liste d'origines CORS.
- `{contact}` : `<APP_PUBLIC_URL>/contact` (page « Contacter l'équipe » déjà existante dans le front).
- **Garde-fou :** si le SMS rendu dépasse 160 caractères ou contient un caractère hors GSM-7, on le journalise en warning (le SMS part quand même).

**N4 ne promet pas de recontact.** L'acheteur garde un moyen d'agir : la carte `REVIEW` de *Mes billets* affiche « Contacter le support » (§6.2).

**E-mails (comptes sans téléphone uniquement) :** même contenu que le SMS, **avec les accents rétablis**, sans le préfixe « Vybe : » (l'expéditeur suffit), et un bouton « Voir mes billets » (N1, N3) ou « Contacter l'équipe » (N2, N4). Objets proposés, **à confirmer par Samuel** :

| Id | Objet proposé |
|---|---|
| N1 | Tes billets pour {event} sont prêts |
| N2 | Ton paiement pour {event} n'a pas abouti |
| N3 | Paiement non confirmé pour {event} |
| N4 | Paiement reçu : vérification en cours |
| Équipe | [Vybe] Paiement à vérifier : {paymentRef} |

**Règles suivies par ces textes** (à conserver si on les modifie un jour) :

- **SMS sans accents ni caractères spéciaux.**
  - Un seul caractère hors de l'alphabet SMS standard (GSM-7) fait passer le SMS en Unicode : il est alors limité à **70 caractères** au lieu de 160, ce qui double ou triple le prix.
  - « é », « è », « à » et « ù » font partie de GSM-7, mais pas « ê », « â », « ç », « î », « ô », « û » ni l'apostrophe typographique.
  - Écrire sans accents est donc la règle la plus simple.
  - Viser **un seul SMS** (≤ 160 caractères).
- **Commencer par « Vybe : »** pour que l'expéditeur soit identifiable, même si le numéro Twilio s'affiche comme expéditeur.
- **Tutoiement** partout.
- **Ne jamais promettre « aucun montant débité »** (N2 / N3). Formulation prudente : « si tu as été débité, contacte-nous ».
- **N3** ne doit pas dire que c'est définitif : un paiement validé en retard peut encore donner un billet.
- **N4** dit que l'argent n'est pas perdu. Pas de référence de paiement ni de promesse de recontact dans le message.
- **Ne pas joindre le billet** à l'e-mail : le QR code reste accessible uniquement par l'endpoint protégé.
- **Alerte équipe :** contenu factuel défini au §7.4 (pas de texte rédigé).

### 7.6 Cadre légal (RDC et France/UE)

Ce sont des **messages de service liés à un achat**, sans publicité. Il ne faut **pas y ajouter de promotion**, sinon ils deviennent de la prospection soumise à consentement.

- **RDC** (public congolais) : le Code du numérique (loi n°23/010) autorise le traitement nécessaire à l'exécution de la commande. La politique de confidentialité doit mentionner Twilio et SendGrid comme sous-traitants.
- **France/UE** (public FR-UE) : la base légale RGPD est l'exécution du contrat (art. 6.1.b), donc pas de consentement requis. Twilio et SendGrid sont des sous-traitants **hors UE** : vérifier que leurs DPA / clauses contractuelles types sont bien citées dans la page *Confidentialité*.

---

## 8. Changements d'API et de données

### 8.1 Base de données (migration)

- Nouvelle table `PaymentNotification` : `id`, `paymentRef`, `kind` (enum `PAID | FAILED | EXPIRED | REVIEW | REVIEW_TEAM`), `channel` (`SMS | EMAIL`), `status` (`SENT | FAILED`), `error?`, `createdAt`, avec la contrainte `@@unique([paymentRef, kind])`.
- **Base Neon partagée :** créer la migration sans l'appliquer sur la base partagée (`migrate dev` est dangereux ici), puis l'appliquer en `migrate deploy` au moment du déploiement.

### 8.2 `GET /order/:paymentRef/status`

- Le type de `status` passe de `PENDING | PAID | FAILED | REVIEW` à **`PENDING | PAID | FAILED | EXPIRED | REVIEW`**.
  - Aujourd'hui, `EXPIRED` est renvoyé comme `FAILED`, et le front affiche « Paiement refusé » pour un paiement qui n'a jamais été refusé.
  - Règle d'agrégation : toutes `EXPIRED` → `EXPIRED` ; un mélange `FAILED` + `EXPIRED` → `FAILED`. Le reste est inchangé.
- Front : mettre à jour `OrderStatus` (`src/types/api.ts`) et `nextPollInterval`, qui doit s'arrêter aussi sur `EXPIRED`.

### 8.3 `GET /me/checkouts` (nouvelle route)

- Réponse `{ checkouts: MyCheckoutDto[] }`, avec **un élément par `paymentRef`** dont les commandes ne sont pas toutes `PAID`.
- Route séparée plutôt qu'un champ ajouté à `GET /me/tickets` : le service des billets et ses tests restent intacts, et le front peut la rafraîchir seule.
  - Statuts concernés : `PENDING` ; `REVIEW` ; `FAILED` / `EXPIRED` de moins de 24 h.
  - Contenu : `paymentRef`, `status` (même agrégation qu'en §8.2), `createdAt`, `currency`, `chargedAmount`, l'événement (id, référence, titre, date, affiche), et les lignes (nom de la catégorie, quantité).
- Tri du plus récent au plus ancien. Plafonné (par exemple 20) pour ne pas alourdir la réponse.
- Les commandes `PAID` restent affichées comme aujourd'hui, via `GET /me/tickets`.
- Chaque élément porte aussi `event.purchaseDeadline` (pour masquer « Réessayer ») et `ticketCategoryId` par ligne (pour pré-remplir le panier).

### 8.4 Reaper

- Fréquence de 5 min et TTL de 10 min (§4).
- Ajoute la purge de `CheckoutRequest` après 24 h, qui revient avec le correctif du §5.

---

## 9. Cas `REVIEW` : procédure manuelle

1. L'équipe reçoit l'alerte (§7.4).
2. Elle vérifie la transaction sur le portail Araka (référence `providerTxnId`).
3. **S'il reste des places :** attribution manuelle. Il faudrait un outil d'admin, qui n'existe pas. En V1 : remboursement.
4. **Sinon :** remboursement Mobile Money par le même circuit que les retraits organisateurs, puis la commande passe à `FAILED` à la main (ou avec un futur outil d'admin).
5. Contact de l'acheteur si nécessaire (le SMS N4 ne le promet pas).

**Questions en attente chez Araka :** existe-t-il un remboursement par API ou depuis le portail ? Quel délai pour une demande de PIN ?

---

## 10. Points connus, laissés tels quels

- **Erreurs INIT 400 d'Araka** (03/12 au soir, 4 commandes : `5ec0d4`, `2fecb0`, `7a4f88`, `f3e4ba`) : la demande est refusée immédiatement et le stock est rendu, donc ce spec n'est pas concerné. **À diagnostiquer à part** (corps de réponse dans `PaymentProviderLog`).
- **Webhook absent** l'après-midi du 01/12 : le suivi depuis *Mes billets* (§6.2) et le reaper toutes les 5 min limitent l'impact à 15 min au pire. Pas d'alerte dédiée en V1.
- **Lignes `NOT_FOUND` juste avant un `200`** lors des vérifications du reaper : bizarrerie non expliquée, sans effet (`NOT_FOUND` est traité comme « en attente »).
- **Panier dont une partie est payée et l'autre non :** `getPaymentStatus` l'affiche en `REVIEW`, alors qu'aucune commande n'est `REVIEW` en base, donc il n'y a pas d'alerte équipe. Ce cas est théorique (un checkout est payé en bloc). À aligner si l'agrégation est reprise.

---

## 11. Tests

**Back (jest) :**
- reaper : la fréquence de 5 min et le TTL lu depuis la constante ;
- `getPaymentStatus` : agrégation avec `EXPIRED` ;
- `/me/checkouts` (filtre des 24 h, plafond, utilisateur courant seulement) ;
- `PaymentNotifier` :
  - envoi unique quand deux résolutions arrivent en parallèle ;
  - pas de N2 après N3 ;
  - N1 après un paiement tardif sur `EXPIRED` ;
  - N4 et alerte équipe sur `REVIEW` ;
  - choix du canal ;
  - compte supprimé ;
  - un échec SendGrid ou Twilio n'interrompt pas le paiement ;
- idempotence I1 : rejouer les tests de `637d864`.

**Front (vitest) :**
- `nextPollInterval` avec `EXPIRED` ;
- écran PIN (bouton « Continuer », pas de compteur, messages) ;
- cartes de *Mes billets* par statut ;
- « Réessayer » pré-rempli et absent pour `PENDING` ;
- suivi depuis *Mes billets* qui s'arrête quand tout est terminé.

**Vérification de bout en bout :** sur staging, un paiement réussi, un refus (PIN faux) et un abandon (expiration au bout de 10 à 15 min). Dans les trois cas, vérifier la notification reçue.

## 12. Décisions (tranchées par Samuel le 2026-12-13)

| Id | Question | Décision |
|---|---|---|
| D1 | Compte avec e-mail **et** téléphone : quel canal ? | **SMS** |
| D2 | Prévenir l'acheteur à 5 min si le paiement est toujours `PENDING` ? | **Non** : message à l'écran ou sur la carte seulement |
| D3 | Envoyer N2 même si l'acheteur voit déjà l'échec à l'écran ? | **Oui** |
| D4 | Tutoiement ou vouvoiement ? | **Tutoiement** (écrans et messages) |
| D5 | Textes N1 à N4 | **Proposition A** pour les quatre, N4 sans référence ni « on te recontacte » (§7.5) |

**Reste ouvert :** les objets des e-mails proposés au §7.5 (ils ne concernent que les comptes sans téléphone).

## 13. Ordre de livraison et déploiement

1. **Back :** correctif I1 (§5), puis reaper 5 min et TTL 10 (§4), puis statut `EXPIRED` (§8.2), puis `GET /me/checkouts` (§8.3), puis notifications (§7, migration).
2. **Front :** écran PIN (§6.1), puis cartes de *Mes billets* et suivi (§6.2), puis « Réessayer » (§6.3).
3. **Déployer le front et le back ensemble** : nouveau statut `EXPIRED` et nouvelle route `GET /me/checkouts`.
4. **Render :** `PAYMENT_PENDING_TTL_MINUTES=10`, nouvelle variable `APP_PUBLIC_URL` (URL publique du front, pour `{lien}` et `{contact}`), et vérifier que `VYBE_TEAM_EMAIL` est bien défini.
5. **Migration** `PaymentNotification` avec `migrate deploy` sur la base cible.
6. Vérifier le tarif Twilio des SMS vers la RDC avant d'activer les SMS.
