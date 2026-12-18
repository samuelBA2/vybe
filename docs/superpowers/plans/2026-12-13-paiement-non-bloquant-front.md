# Paiement non bloquant : plan frontend

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** l'acheteur n'est plus bloqué pendant le paiement Mobile Money.
- Il a un écran « Valide avec ton code PIN », qu'il peut quitter.
- *Mes billets* affiche des cartes « en cours », « non abouti », « non confirmé à temps » et « vérification ». Elles se mettent à jour seules.
- Un bouton « Réessayer » rouvre l'achat avec le panier pré-rempli.

**Architecture :**
- Nouvel appel `GET /me/checkouts` (hook `useMyCheckouts`).
- Composant `CheckoutCards`, affiché en tête de l'onglet *Mes billets*. Chaque carte `PENDING` réutilise `useOrderStatus` : c'est lui qui déclenche la re-vérification côté serveur auprès d'Araka.
- `Buy.tsx` :
  - affiche l'écran d'attente dès le clic ;
  - gère le statut `EXPIRED` ;
  - accepte `?items=cat:qty,...` pour pré-remplir le panier.

**Tech Stack :** React 18, Vite, TanStack Query v5, Vitest + Testing Library, Tailwind, lucide-react, sonner.

**Prérequis :** le plan back `docs/superpowers/plans/2026-12-13-paiement-non-bloquant-back.md`, qui fournit `EXPIRED` et `GET /me/checkouts`. Les deux se déploient ensemble.

**Spec :** `docs/superpowers/specs/2026-12-12-paiement-non-bloquant-notifications-design.md` (§6).

## Global Constraints

**Git**
- Repo `/Users/user/vybeFrontend`. Branche dédiée `feat/paiement-non-bloquant`, créée depuis `main` à jour.
- **Pas de commit sans accord explicite de Samuel.** Jamais de `Co-Authored-By`. Samuel pousse lui-même.

**Actions base de données et production : jamais exécutées par Claude ni par un sous-agent**
- Interdit à l'exécutant : `prisma migrate deploy/dev/reset/resolve`, `prisma db push/execute`, tout SQL en écriture, seed, lancer le back (`npm run start:dev`) avec un vrai `DATABASE_URL` (le `.env` local pointe sur la prod Neon : les crons reaper et purge y écriraient), variables d'env Render, déploiement Render ou Vercel, push ou merge vers `main`.
- Permis : générer des fichiers (code, migration via `prisma migrate diff`), `npx prisma generate`, tests unitaires (Prisma mocké), `tsc`, ESLint, build.
- Si une étape demande une action interdite : ne pas la faire, l'ajouter à la liste « À faire par Samuel » rendue en fin de tâche (commande exacte, ordre, pourquoi).

**Textes**
- **Tutoiement** dans tous les textes (décision D4). L'écran d'attente actuel (« Validez… votre téléphone ») passe au « tu ».
- **Interdit à l'écran tant que le serveur n'a pas tranché :** « expiré », « annulé », « aucun montant débité ». Ne **jamais** écrire « aucun montant débité », même après un échec.
- **Codes USSD :** ne pas en inventer. Indiquer seulement d'ouvrir le menu de l'opérateur.

**Comportement**
- « Réessayer » n'est **jamais** proposé pour un paiement `PENDING`. Il l'est pour `FAILED` / `EXPIRED`, seulement si `event.purchaseDeadline` n'est pas dépassée.
- Le numéro Mobile Money n'est pas conservé côté serveur. Un « Réessayer » depuis *Mes billets* pré-remplit le **panier seulement**. Depuis l'écran d'attente, le panier, l'opérateur et le numéro restent en mémoire (comportement actuel).

**Tests et lint**
- `npx vitest run <fichier>` pour un fichier, `npm test` pour tout.
- `npx eslint <fichiers>` pour le lint.

---

## Fichiers

| Fichier | Rôle |
|---|---|
| `src/types/api.ts` (modif) | `OrderStatus` + `EXPIRED` ; `MyCheckoutDto`, `MyCheckoutsResponseDto` |
| `src/services/tickets.service.ts` (modif) | `getMyCheckouts()` |
| `src/hooks/queries/keys.ts` (modif) | `checkouts.mine` |
| `src/hooks/queries/use-checkouts.ts` (nouveau) | `useMyCheckouts` |
| `src/lib/checkout-retry.ts` (nouveau) | encode/décode `?items=` (pur) |
| `src/components/vybe/CheckoutCards.tsx` (nouveau) | cartes non payées + suivi + Réessayer |
| `src/components/vybe/Tickets.tsx` (modif) | insère `CheckoutCards` dans l'onglet *Mes billets* |
| `src/components/vybe/Buy.tsx` (modif) | écran PIN, attente immédiate, `EXPIRED`, pré-remplissage `?items=` |

---

### Task 0 : Branche

- [ ] **Step 1 :**

```bash
cd /Users/user/vybeFrontend
git switch feat/paiement-non-bloquant   # déjà créée le 2026-12-14 depuis origin/main (4e3fb71)
npm test 2>&1 | tail -5
```

Si la branche n'existe pas : `git fetch origin && git switch --no-track -c feat/paiement-non-bloquant origin/main`.

Attendu : on est sur la branche et la suite est verte. Si elle n'est pas verte au départ, s'arrêter et le signaler.

---

### Task 1 : Types, service, clé et hook `useMyCheckouts`

**Files :**
- Modify : `src/types/api.ts`
- Modify : `src/services/tickets.service.ts`
- Modify : `src/hooks/queries/keys.ts`
- Create : `src/hooks/queries/use-checkouts.ts`
- Test : `src/services/tickets.service.test.ts`, `src/hooks/queries/use-payments.test.ts` (s'il existe, sinon le créer)

**Interfaces :**
- Produit :
  - `type OrderStatus = "PENDING" | "PAID" | "FAILED" | "EXPIRED" | "REVIEW"` ;
  - `MyCheckoutDto` et `MyCheckoutsResponseDto` (ci-dessous) ;
  - `ticketsService.getMyCheckouts(signal?)` ;
  - `queryKeys.checkouts.mine` ;
  - `useMyCheckouts(enabled = true)`.

- [ ] **Step 1 : écrire les tests en échec**

Dans `src/services/tickets.service.test.ts`, en suivant le modèle des tests `getMine` existants (même mock de `api`) :

```ts
  it("getMyCheckouts → GET /me/checkouts", async () => {
    // Même mock que les tests getMine du fichier.
    await ticketsService.getMyCheckouts();
    expect(apiGetMock).toHaveBeenCalledWith("/me/checkouts", expect.anything());
  });
```

(`apiGetMock` = le nom du mock `api.get` utilisé dans ce fichier. Lire l'en-tête du fichier et reprendre le même.)

Pour `nextPollInterval` (dans `use-payments.test.ts`, à créer s'il n'existe pas) :

```ts
import { describe, expect, it } from "vitest";
import { nextPollInterval } from "@/hooks/queries/use-payments";

describe("nextPollInterval", () => {
  it("continue tant que PENDING ou inconnu", () => {
    expect(nextPollInterval(undefined)).toBe(3000);
    expect(nextPollInterval("PENDING")).toBe(3000);
  });
  it("s'arrête sur tout statut final, EXPIRED compris", () => {
    for (const s of ["PAID", "FAILED", "EXPIRED", "REVIEW"] as const) {
      expect(nextPollInterval(s)).toBe(false);
    }
  });
});
```

Run : `npx vitest run src/services/tickets.service.test.ts src/hooks/queries/use-payments.test.ts`
Attendu : FAIL (`getMyCheckouts` n'existe pas ; `"EXPIRED"` refusé par le typage, ou test en échec selon la config).

- [ ] **Step 2 : types (`src/types/api.ts`)**

Remplacer `export type OrderStatus = "PENDING" | "PAID" | "FAILED" | "REVIEW";` par :

```ts
/** EXPIRED ≠ FAILED : jamais refusé, juste pas confirmé à temps (un paiement
 *  tardif peut encore donner le billet). */
export type OrderStatus = "PENDING" | "PAID" | "FAILED" | "EXPIRED" | "REVIEW";
```

Ajouter juste après `OrderStatusDto` :

```ts
/** Une tentative d'achat non payée (GET /me/checkouts) : un checkout = un paymentRef. */
export interface MyCheckoutDto {
  paymentRef: string;
  status: Exclude<OrderStatus, "PAID">;
  createdAt: string;
  currency: PaymentCurrency;
  chargedAmount: number;
  event: {
    id: string;
    reference: string;
    title: string;
    startDate: string;
    purchaseDeadline: string;
    posterUrl: string | null;
  };
  lines: { ticketCategoryId: string; categoryName: string; quantity: number }[];
}

export interface MyCheckoutsResponseDto {
  checkouts: MyCheckoutDto[];
}
```

- [ ] **Step 3 : service (`src/services/tickets.service.ts`)**

Ajouter `MyCheckoutsResponseDto` à l'import de types, puis, après `getMyGifts` :

```ts
  /** Tentatives d'achat non payées (cartes « en cours » / échec / vérification). */
  getMyCheckouts(signal?: AbortSignal): Promise<MyCheckoutsResponseDto> {
    return api.get<MyCheckoutsResponseDto>("/me/checkouts", { signal });
  },
```

- [ ] **Step 4 : clé et hook**

`src/hooks/queries/keys.ts`, après `tickets` :

```ts
  checkouts: {
    mine: ["checkouts", "mine"] as const,
  },
```

`src/hooks/queries/use-checkouts.ts` :

```ts
/* Tentatives d'achat non payées de l'utilisateur (GET /me/checkouts).
 * Pas de polling ici : chaque carte PENDING suit SON statut via useOrderStatus
 * (qui fait re-vérifier le paiement côté serveur), puis invalide cette requête. */
import { useQuery } from "@tanstack/react-query";
import { ticketsService } from "@/services/tickets.service";
import { queryKeys } from "./keys";

export function useMyCheckouts(enabled = true) {
  return useQuery({
    queryKey: queryKeys.checkouts.mine,
    queryFn: ({ signal }) => ticketsService.getMyCheckouts(signal),
    enabled,
  });
}
```

Dans `src/hooks/queries/use-tickets.ts`, `useCreateOrder.onSuccess` : ajouter `queryClient.invalidateQueries({ queryKey: queryKeys.checkouts.mine });`.

- [ ] **Step 5 : lancer les tests**

Run : `npx vitest run src/services/tickets.service.test.ts src/hooks/queries/use-payments.test.ts`
Attendu : PASS. `nextPollInterval` n'a pas besoin de changer : il s'arrête déjà sur tout statut différent de `PENDING`.

- [ ] **Step 6 : commit (si autorisé)**

```bash
npx eslint src/types/api.ts src/services/tickets.service.ts src/hooks/queries/keys.ts src/hooks/queries/use-checkouts.ts src/hooks/queries/use-tickets.ts
git add src/types/api.ts src/services/tickets.service.ts src/services/tickets.service.test.ts src/hooks/queries/keys.ts src/hooks/queries/use-checkouts.ts src/hooks/queries/use-tickets.ts src/hooks/queries/use-payments.test.ts
git commit -m "feat(paiement): statut EXPIRED + GET /me/checkouts côté client"
```

---

### Task 2 : Encodage du panier pour « Réessayer » (`?items=`)

**Files :**
- Create : `src/lib/checkout-retry.ts`
- Create : `src/lib/checkout-retry.test.ts`

**Interfaces :**
- Produit :
  - `encodeRetryItems(lines: { ticketCategoryId: string; quantity: number }[]): string` ;
  - `parseRetryItems(param: string | null): Record<string, number>` ;
  - `retryBuyUrl(eventId: string, lines): string`.

- [ ] **Step 1 : écrire les tests en échec**

```ts
import { describe, expect, it } from "vitest";
import { encodeRetryItems, parseRetryItems, retryBuyUrl } from "@/lib/checkout-retry";

describe("checkout-retry", () => {
  it("encode puis décode le panier", () => {
    const enc = encodeRetryItems([
      { ticketCategoryId: "c1", quantity: 2 },
      { ticketCategoryId: "c2", quantity: 1 },
    ]);
    expect(enc).toBe("c1:2,c2:1");
    expect(parseRetryItems(enc)).toEqual({ c1: 2, c2: 1 });
  });

  it("ignore les entrées invalides (quantité ≤ 0, non entière, vide)", () => {
    expect(parseRetryItems("c1:0,c2:-1,c3:abc,:2,c4:1.5,c5:3")).toEqual({ c5: 3 });
    expect(parseRetryItems(null)).toEqual({});
    expect(parseRetryItems("")).toEqual({});
  });

  it("construit l'URL d'achat", () => {
    expect(retryBuyUrl("ev 1", [{ ticketCategoryId: "c1", quantity: 2 }]))
      .toBe("/events/ev%201/buy?items=c1%3A2");
  });
});
```

Run : `npx vitest run src/lib/checkout-retry.test.ts`
Attendu : FAIL (module introuvable).

- [ ] **Step 2 : implémenter (`src/lib/checkout-retry.ts`)**

```ts
/* « Réessayer » depuis Mes billets : le panier d'un checkout non payé est passé à
 * la page d'achat via ?items=catId:qty,... (aucune donnée personnelle dans l'URL :
 * le numéro Mobile Money n'est jamais conservé ni transmis). */

type Line = { ticketCategoryId: string; quantity: number };

export function encodeRetryItems(lines: Line[]): string {
  return lines.map((l) => `${l.ticketCategoryId}:${l.quantity}`).join(",");
}

export function parseRetryItems(param: string | null): Record<string, number> {
  const out: Record<string, number> = {};
  if (!param) return out;
  for (const part of param.split(",")) {
    const [id, raw] = part.split(":");
    const qty = Number(raw);
    if (!id || !Number.isInteger(qty) || qty <= 0) continue;
    out[id] = qty;
  }
  return out;
}

export function retryBuyUrl(eventId: string, lines: Line[]): string {
  const q = new URLSearchParams({ items: encodeRetryItems(lines) });
  return `/events/${encodeURIComponent(eventId)}/buy?${q.toString()}`;
}
```

- [ ] **Step 3 : lancer les tests**

Run : `npx vitest run src/lib/checkout-retry.test.ts`
Attendu : PASS.

- [ ] **Step 4 : commit (si autorisé)**

```bash
npx eslint src/lib/checkout-retry.ts
git add src/lib/checkout-retry.ts src/lib/checkout-retry.test.ts
git commit -m "feat(paiement): encodage du panier pour « Réessayer »"
```

---

### Task 3 : Cartes de checkouts dans *Mes billets*

**Files :**
- Create : `src/components/vybe/CheckoutCards.tsx`
- Create : `src/components/vybe/CheckoutCards.test.tsx`
- Modify : `src/components/vybe/Tickets.tsx`
- Modify : `src/components/vybe/Tickets.test.tsx` (ajouter `getMyCheckouts` au mock)

**Interfaces :**
- Consomme : `useMyCheckouts` (Task 1), `useOrderStatus(paymentRef)` (existant, `use-payments.ts`), `retryBuyUrl` (Task 2), `formatMoneyIn` (`src/lib/payments.ts`), `formatEventDate` (`src/lib/format.ts`).
- Produit : `<CheckoutCards enabled: boolean />`, qui ne rend **rien** s'il n'y a aucun checkout.

**Textes des cartes (tutoiement) :**

| Statut | Badge | Ligne d'explication | Action |
|---|---|---|---|
| `PENDING` | « Paiement en cours » | « Valide avec ton code PIN sur ton téléphone. Ton billet apparaîtra ici dès la confirmation. » | — |
| `FAILED` | « Paiement non abouti » | « Si tu as été débité, contacte-nous. » | **Réessayer** |
| `EXPIRED` | « Paiement non confirmé à temps » | « Si tu l'as validé, ton billet arrivera ici. Sinon, réessaie. » | **Réessayer** |
| `REVIEW` | « Paiement reçu, vérification en cours » | « Ton argent n'est pas perdu. » | **Contacter le support** (lien `/contact`) |

Un bloc « QR après confirmation » avec un cadenas remplace le QR code sur **toutes** ces cartes.

- [ ] **Step 1 : écrire les tests en échec (`CheckoutCards.test.tsx`)**

```tsx
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { CheckoutCards } from "@/components/vybe/CheckoutCards";
import type { MyCheckoutDto } from "@/types/api";

const navigate = vi.fn();
vi.mock("react-router-dom", () => ({ useNavigate: () => navigate }));

const useMyCheckoutsMock = vi.fn();
vi.mock("@/hooks/queries/use-checkouts", () => ({ useMyCheckouts: (e: boolean) => useMyCheckoutsMock(e) }));
const useOrderStatusMock = vi.fn();
vi.mock("@/hooks/queries/use-payments", () => ({ useOrderStatus: (r: string | null) => useOrderStatusMock(r) }));

const FUTURE = "2099-01-01T20:00:00Z";
const PAST = "2000-01-01T20:00:00Z";
const checkout = (over: Partial<MyCheckoutDto> = {}): MyCheckoutDto => ({
  paymentRef: "ref-1",
  status: "PENDING",
  createdAt: "2026-12-13T10:00:00Z",
  currency: "USD",
  chargedAmount: 20,
  event: { id: "ev-1", reference: "VYBE-1", title: "Fête à Kin", startDate: FUTURE, purchaseDeadline: FUTURE, posterUrl: null },
  lines: [{ ticketCategoryId: "c1", categoryName: "VIP", quantity: 2 }],
  ...over,
});

function renderIt(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { client, ...render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>) };
}

beforeEach(() => {
  navigate.mockReset();
  useOrderStatusMock.mockReset().mockReturnValue({ data: undefined });
});

describe("CheckoutCards", () => {
  it("aucun checkout → ne rend rien", () => {
    useMyCheckoutsMock.mockReturnValue({ data: { checkouts: [] } });
    const { container } = renderIt(<CheckoutCards enabled />);
    expect(container).toBeEmptyDOMElement();
  });

  it("PENDING : badge, explication, cadenas, pas de Réessayer, suivi du statut", () => {
    useMyCheckoutsMock.mockReturnValue({ data: { checkouts: [checkout()] } });
    renderIt(<CheckoutCards enabled />);
    expect(screen.getByText("Paiement en cours")).toBeInTheDocument();
    expect(screen.getByText(/QR après confirmation/i)).toBeInTheDocument();
    expect(screen.getByText(/2 × VIP/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /réessayer/i })).not.toBeInTheDocument();
    expect(useOrderStatusMock).toHaveBeenCalledWith("ref-1");
  });

  it("carte non PENDING → pas de suivi du statut", () => {
    useMyCheckoutsMock.mockReturnValue({ data: { checkouts: [checkout({ status: "FAILED" })] } });
    renderIt(<CheckoutCards enabled />);
    expect(useOrderStatusMock).toHaveBeenCalledWith(null);
  });

  it("FAILED : Réessayer ouvre l'achat avec le panier pré-rempli", () => {
    useMyCheckoutsMock.mockReturnValue({ data: { checkouts: [checkout({ status: "FAILED" })] } });
    renderIt(<CheckoutCards enabled />);
    expect(screen.getByText("Paiement non abouti")).toBeInTheDocument();
    expect(screen.getByText(/si tu as été débité, contacte-nous/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /réessayer/i }));
    expect(navigate).toHaveBeenCalledWith("/events/ev-1/buy?items=c1%3A2");
  });

  it("EXPIRED : texte prudent + Réessayer", () => {
    useMyCheckoutsMock.mockReturnValue({ data: { checkouts: [checkout({ status: "EXPIRED" })] } });
    renderIt(<CheckoutCards enabled />);
    expect(screen.getByText("Paiement non confirmé à temps")).toBeInTheDocument();
    expect(screen.getByText(/si tu l'as validé, ton billet arrivera ici/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /réessayer/i })).toBeInTheDocument();
  });

  it("ventes clôturées → pas de Réessayer", () => {
    useMyCheckoutsMock.mockReturnValue({
      data: { checkouts: [checkout({ status: "EXPIRED", event: { ...checkout().event, purchaseDeadline: PAST } })] },
    });
    renderIt(<CheckoutCards enabled />);
    expect(screen.queryByRole("button", { name: /réessayer/i })).not.toBeInTheDocument();
  });

  it("REVIEW : lien Contacter le support, pas de Réessayer", () => {
    useMyCheckoutsMock.mockReturnValue({ data: { checkouts: [checkout({ status: "REVIEW" })] } });
    renderIt(<CheckoutCards enabled />);
    expect(screen.getByText("Paiement reçu, vérification en cours")).toBeInTheDocument();
    expect(screen.getByText(/ton argent n'est pas perdu/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /contacter le support/i }));
    expect(navigate).toHaveBeenCalledWith("/contact");
    expect(screen.queryByRole("button", { name: /réessayer/i })).not.toBeInTheDocument();
  });

  it("jamais « aucun montant débité »", () => {
    useMyCheckoutsMock.mockReturnValue({
      data: { checkouts: (["PENDING", "FAILED", "EXPIRED", "REVIEW"] as const).map((s, i) => checkout({ status: s, paymentRef: `r${i}` })) },
    });
    renderIt(<CheckoutCards enabled />);
    expect(screen.queryByText(/aucun montant/i)).not.toBeInTheDocument();
  });

});
```

Ajouter ce dernier test dans le même `describe` (le `QueryClient` est créé avant le rendu pour pouvoir espionner `invalidateQueries`) :

```tsx
  it("le suivi passe à un statut final → rafraîchit checkouts et billets", async () => {
    useMyCheckoutsMock.mockReturnValue({ data: { checkouts: [checkout()] } });
    useOrderStatusMock.mockReturnValue({ data: { paymentRef: "ref-1", status: "PAID", currency: "USD", chargedAmount: 20 } });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const spy = vi.spyOn(client, "invalidateQueries");
    render(<QueryClientProvider client={client}><CheckoutCards enabled /></QueryClientProvider>);
    await waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ["checkouts", "mine"] }));
    expect(spy).toHaveBeenCalledWith({ queryKey: ["tickets", "mine"] });
  });
```

Run : `npx vitest run src/components/vybe/CheckoutCards.test.tsx`
Attendu : FAIL (module introuvable).

- [ ] **Step 2 : implémenter (`src/components/vybe/CheckoutCards.tsx`)**

```tsx
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Lock, Loader2 } from "lucide-react";
import { useMyCheckouts } from "@/hooks/queries/use-checkouts";
import { useOrderStatus } from "@/hooks/queries/use-payments";
import { queryKeys } from "@/hooks/queries/keys";
import { retryBuyUrl } from "@/lib/checkout-retry";
import { formatMoneyIn } from "@/lib/payments";
import { formatEventDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { MyCheckoutDto } from "@/types/api";

/* ------------------------------------------------------------------ *
 * Tentatives d'achat non payées (GET /me/checkouts), en tête de       *
 * « Mes billets ». Aucune ne porte de QR : le billet n'existe qu'au    *
 * paiement confirmé. Une carte PENDING suit son statut (useOrderStatus *
 * → re-vérification serveur auprès d'Araka) ; dès qu'il est final, on  *
 * rafraîchit les checkouts ET les billets (la carte devient le billet).*
 * ------------------------------------------------------------------ */

const COPY: Record<MyCheckoutDto["status"], { badge: string; hint: string; tone: string }> = {
  PENDING: {
    badge: "Paiement en cours",
    hint: "Valide avec ton code PIN sur ton téléphone. Ton billet apparaîtra ici dès la confirmation.",
    tone: "bg-amber-100 text-amber-800",
  },
  FAILED: {
    badge: "Paiement non abouti",
    hint: "Si tu as été débité, contacte-nous.",
    tone: "bg-red-100 text-red-700",
  },
  EXPIRED: {
    badge: "Paiement non confirmé à temps",
    hint: "Si tu l'as validé, ton billet arrivera ici. Sinon, réessaie.",
    tone: "bg-muted text-muted-foreground",
  },
  REVIEW: {
    badge: "Paiement reçu, vérification en cours",
    hint: "Ton argent n'est pas perdu.",
    tone: "bg-blue-100 text-blue-800",
  },
};

function CheckoutCard({ checkout }: { checkout: MyCheckoutDto }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const isPending = checkout.status === "PENDING";
  // Suivi actif seulement pour une carte en cours (null = requête désactivée).
  const live = useOrderStatus(isPending ? checkout.paymentRef : null);
  const liveStatus = live.data?.status;

  useEffect(() => {
    if (!isPending || !liveStatus || liveStatus === "PENDING") return;
    void qc.invalidateQueries({ queryKey: queryKeys.checkouts.mine });
    void qc.invalidateQueries({ queryKey: queryKeys.tickets.mine });
  }, [isPending, liveStatus, qc]);

  const copy = COPY[checkout.status];
  const salesOpen = new Date(checkout.event.purchaseDeadline).getTime() > Date.now();
  const canRetry = (checkout.status === "FAILED" || checkout.status === "EXPIRED") && salesOpen;

  return (
    <article
      className={cn(
        "rounded-3xl bg-card p-5 space-y-3",
        isPending ? "border border-dashed border-border" : "border border-border",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-bold text-foreground truncate">{checkout.event.title}</h3>
          <p className="text-xs text-muted-foreground">{formatEventDate(checkout.event.startDate)}</p>
        </div>
        <span className={cn("text-[11px] font-semibold px-2 py-1 rounded-lg whitespace-nowrap", copy.tone)}>
          {copy.badge}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">
        {checkout.lines.map((l) => `${l.quantity} × ${l.categoryName}`).join(" · ")} ·{" "}
        {formatMoneyIn(checkout.chargedAmount, checkout.currency)}
      </p>
      <div className="h-20 rounded-2xl bg-muted/60 grid place-items-center text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-2">
          {isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
          QR après confirmation
        </span>
      </div>
      <p className="text-sm text-muted-foreground">{copy.hint}</p>
      {canRetry && (
        <button
          type="button"
          onClick={() => navigate(retryBuyUrl(checkout.event.id, checkout.lines))}
          className="w-full h-11 rounded-xl text-sm font-semibold text-white bg-gradient-vybe"
        >
          Réessayer
        </button>
      )}
      {checkout.status === "REVIEW" && (
        <button
          type="button"
          onClick={() => navigate("/contact")}
          className="w-full h-11 rounded-xl text-sm font-semibold border border-border"
        >
          Contacter le support
        </button>
      )}
    </article>
  );
}

export function CheckoutCards({ enabled }: { enabled: boolean }) {
  const { data } = useMyCheckouts(enabled);
  const checkouts = data?.checkouts ?? [];
  if (checkouts.length === 0) return null;
  return (
    <section className="space-y-4 mb-10">
      <p className="text-xs font-bold uppercase tracking-wider text-accent">Achats en cours</p>
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
        {checkouts.map((c) => (
          <CheckoutCard key={c.paymentRef} checkout={c} />
        ))}
      </div>
    </section>
  );
}
```

Si `formatEventDate` attend une `string` (c'est le cas) : `checkout.event.startDate` est une `string`, donc pas de conversion.

- [ ] **Step 3 : lancer les tests du composant**

Run : `npx vitest run src/components/vybe/CheckoutCards.test.tsx`
Attendu : PASS.

- [ ] **Step 4 : insérer dans *Mes billets* (`Tickets.tsx`)**

Importer `import { CheckoutCards } from "./CheckoutCards";`. Ajouter `<CheckoutCards enabled={!isGuest} />` **juste après** `<TicketsTabBar tab={tab} setTab={setTab} />`, dans **deux** branches de l'onglet *Mes billets* : l'état vide (`if (isEmpty)`) et le rendu des billets (dernier `return`). Pas dans l'onglet « Offerts », ni dans les états chargement/erreur.

Dans `Tickets.test.tsx`, compléter le mock du service :

```ts
vi.mock("@/services/tickets.service", () => ({
  ticketsService: { getMine: vi.fn(), getMyGifts: vi.fn(), getMyCheckouts: vi.fn(), createOrder: vi.fn() },
}));
const getMyCheckoutsMock = vi.mocked(ticketsService.getMyCheckouts);
```

Dans `beforeEach` : `getMyCheckoutsMock.mockReset().mockResolvedValue({ checkouts: [] });`

Ajouter ce test :

```tsx
  it("affiche une carte « Paiement en cours » au-dessus de l'état vide", async () => {
    useAuthMock.mockReturnValue({ ...baseCtx, status: "authenticated", user: FAKE_USER });
    getMineMock.mockResolvedValue({ upcoming: [], past: [], truncated: false });
    getMyCheckoutsMock.mockResolvedValue({ checkouts: [{
      paymentRef: "ref-1", status: "PENDING", createdAt: "2026-12-13T10:00:00Z", currency: "USD", chargedAmount: 20,
      event: { id: "ev-1", reference: "VYBE-1", title: "Fête à Kin", startDate: "2099-01-01T20:00:00Z", purchaseDeadline: "2099-01-01T18:00:00Z", posterUrl: null },
      lines: [{ ticketCategoryId: "c1", categoryName: "VIP", quantity: 2 }],
    }] });
    renderInProvider(<Tickets />);
    expect(await screen.findByText("Paiement en cours")).toBeInTheDocument();
    expect(screen.getByText(/aucun ticket/i)).toBeInTheDocument();
  });
```

`CheckoutCards` utilise `useNavigate`. Si `Tickets.test.tsx` ne monte pas de routeur, envelopper le rendu dans `MemoryRouter` (`import { MemoryRouter } from "react-router-dom";`, dans `renderInProvider`). Le composant `CheckoutCard` d'un statut `PENDING` appelle `useOrderStatus`, donc `ticketsService.getOrderStatus` : ajouter `getOrderStatus: vi.fn().mockResolvedValue({ paymentRef: "ref-1", status: "PENDING", currency: "USD", chargedAmount: 20 })` au mock du service.

- [ ] **Step 5 : lancer les tests**

Run : `npx vitest run src/components/vybe/Tickets.test.tsx src/components/vybe/CheckoutCards.test.tsx`
Attendu : PASS.

- [ ] **Step 6 : commit (si autorisé)**

```bash
npx eslint src/components/vybe/CheckoutCards.tsx src/components/vybe/Tickets.tsx
git add src/components/vybe/CheckoutCards.tsx src/components/vybe/CheckoutCards.test.tsx src/components/vybe/Tickets.tsx src/components/vybe/Tickets.test.tsx
git commit -m "feat(paiement): cartes d'achats non payés dans Mes billets (suivi + Réessayer)"
```

---

### Task 4 : Écran « Valide avec ton code PIN » dans `Buy.tsx`

> **Base de code :** cette tâche part du `Buy.tsx` de `origin/main` au 2026-12-14 (commit `4e3fb71`). Ce fichier contient déjà l'écran de succès `PAID` (PR #43) et l'écran d'attente enrichi (PR #45 : téléphone animé, 3 étapes de suivi, compteur `mm:ss`). **On garde l'animation, les étapes et l'écran de succès.** On retire seulement le compteur et la phrase « Garde cette page ouverte », qui contredisent le spec §6.1.

**Files :**
- Modify : `src/components/vybe/Buy.tsx`
- Test : `src/components/vybe/Buy.test.tsx`

**Interfaces :**
- Consomme : `parseRetryItems` (Task 2) et `OrderStatus` avec `EXPIRED` (Task 1).

**Comportement :**
1. Au clic sur « Payer », on passe **immédiatement** à l'étape `wait`. Si la création de commande échoue, on revient à `pay` avec le message d'erreur.
2. Écran d'attente (`PENDING` ou pas encore de réponse), sans délai dépassé :
   - animation du téléphone : **inchangée** ;
   - titre « Valide avec ton code PIN » (remplace « Validez le paiement sur votre téléphone ») ;
   - « Une demande {nom de l'opérateur} arrive sur ton téléphone. » ;
   - les 3 étapes de suivi : **conservées**. Différence : tant que le serveur n'a pas répondu (`paymentRef` vide), « Demande de paiement envoyée » est *en cours* et pas encore *faite* ;
   - **plus de compteur `mm:ss`** (les points animés restent) ;
   - après 20 s, « Pas reçu la demande ? Ouvre le menu {nom de l'opérateur} de ton téléphone pour valider le paiement en attente. » ;
   - « Tu peux fermer cette page, ton billet arrivera dans Mes billets. » (remplace « Garde cette page ouverte… ») et un bouton **Continuer** qui mène à `/tickets`.
3. Au bout de 3 min (`POLL_TIMEOUT_MS`, inchangé) : « Toujours en attente de confirmation. Tu peux fermer cette page, on te préviendra par SMS ou e-mail. », avec les boutons « Vérifier maintenant » et « Continuer ».
4. `PAID` : **inchangé** (écran « Paiement réussi 🎉 » et bouton « Voir les tickets », pas de redirection automatique).
5. `FAILED` : « Le paiement n'a pas abouti. Si tu as été débité, contacte-nous. » (remplace « Paiement refusé ou échoué. ») et le bouton « Réessayer » (comportement actuel : retour à `pay`, saisie conservée).
6. `EXPIRED` (nouveau) : « Paiement non confirmé à temps. Si tu l'as validé, ton billet arrivera dans Mes billets. Sinon, réessaie. », avec « Réessayer » et « Continuer ».
7. `REVIEW` : « Paiement reçu, vérification en cours. Ton argent n'est pas perdu. » et le bouton « Contacter le support » (`/contact`).
8. `?items=c1:2,c2:1` pré-remplit le panier, avec les mêmes garde-fous que `?tier=` (stock restant) plus `maxPerOrder`. Il est prioritaire sur `?tier=`.

- [ ] **Step 1 : écrire les tests en échec (`Buy.test.tsx`)**

a) Le mock `react-router-dom` fige `useSearchParams` sur des paramètres vides. Le rendre pilotable :

```ts
let search = new URLSearchParams();
vi.mock("react-router-dom", () => ({
  useNavigate: () => navigate,
  useParams: () => ({ id: "ev1" }),
  useSearchParams: () => [search, vi.fn()],
}));
```

et ajouter `search = new URLSearchParams();` au début du `beforeEach`.

b) Ajouter `act` à l'import de `@testing-library/react` :

```ts
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
```

c) **Remplacer** le test existant « pendant l'attente (PENDING) : étapes de suivi + temps écoulé affichés » (il attend l'ancien titre et `0:00`) par :

```tsx
  it("pendant l'attente (PENDING) : écran PIN, étapes de suivi, Continuer vers /tickets, pas de compteur", () => {
    useOrderStatusMock.mockReturnValue({ data: { paymentRef: "p1", status: "PENDING", currency: "USD", chargedAmount: 100 } });
    render(<Buy paymentRefForTest="p1" />);
    expect(screen.getByText("Valide avec ton code PIN")).toBeInTheDocument();
    expect(screen.getByText("Demande de paiement envoyée")).toBeInTheDocument();
    expect(screen.getByText("En attente de ta validation (PIN)")).toBeInTheDocument();
    expect(screen.getByText("Confirmation du paiement")).toBeInTheDocument();
    expect(screen.getByText(/tu peux fermer cette page/i)).toBeInTheDocument();
    expect(screen.queryByText(/garde cette page ouverte/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/\d+:\d{2}/)).not.toBeInTheDocument(); // plus de compteur mm:ss
    fireEvent.click(screen.getByRole("button", { name: /continuer/i }));
    expect(navigate).toHaveBeenCalledWith("/tickets");
  });
```

d) Ajouter dans le `describe` :

```tsx
  it("« Pas reçu la demande ? » apparaît après 20 s", () => {
    vi.useFakeTimers();
    try {
      useOrderStatusMock.mockReturnValue({ data: undefined });
      render(<Buy paymentRefForTest="p1" />);
      expect(screen.queryByText(/pas reçu la demande/i)).not.toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(20_000); });
      expect(screen.getByText(/pas reçu la demande/i)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("EXPIRED : texte prudent, Réessayer et Continuer, jamais « refusé »", () => {
    useOrderStatusMock.mockReturnValue({ data: { paymentRef: "p1", status: "EXPIRED", currency: "USD", chargedAmount: 100 } });
    render(<Buy paymentRefForTest="p1" />);
    expect(screen.getByText(/paiement non confirmé à temps/i)).toBeInTheDocument();
    expect(screen.queryByText(/refusé/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /réessayer/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /continuer/i })).toBeInTheDocument();
  });

  it("FAILED : « si tu as été débité », jamais « refusé » ni « aucun montant débité »", () => {
    useOrderStatusMock.mockReturnValue({ data: { paymentRef: "p1", status: "FAILED", currency: "USD", chargedAmount: 100 } });
    render(<Buy paymentRefForTest="p1" />);
    expect(screen.getByText(/si tu as été débité, contacte-nous/i)).toBeInTheDocument();
    expect(screen.queryByText(/refusé/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/aucun montant/i)).not.toBeInTheDocument();
  });

  it("REVIEW : Contacter le support", () => {
    useOrderStatusMock.mockReturnValue({ data: { paymentRef: "p1", status: "REVIEW", currency: "USD", chargedAmount: 100 } });
    render(<Buy paymentRefForTest="p1" />);
    expect(screen.getByText(/ton argent n'est pas perdu/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /contacter le support/i }));
    expect(navigate).toHaveBeenCalledWith("/contact");
  });

  it("délai de 3 min dépassé : texte rassurant + Vérifier maintenant + Continuer", () => {
    vi.useFakeTimers();
    try {
      useOrderStatusMock.mockReturnValue({ data: { paymentRef: "p1", status: "PENDING", currency: "USD", chargedAmount: 100 }, refetch: vi.fn() });
      render(<Buy paymentRefForTest="p1" />);
      act(() => { vi.advanceTimersByTime(3 * 60_000); });
      expect(screen.getByText(/on te préviendra par SMS ou e-mail/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /vérifier maintenant/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /continuer/i })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("?items= pré-remplit le panier (catégorie inconnue ignorée)", () => {
    search = new URLSearchParams("items=c1:3,inconnue:2");
    render(<Buy />);
    expect(screen.getByText("3")).toBeInTheDocument(); // compteur de la catégorie Standard
  });

  it("?items= est borné par maxPerOrder", () => {
    search = new URLSearchParams("items=c1:40"); // maxPerOrder = 10, stock = 50
    render(<Buy />);
    expect(screen.getByText("10")).toBeInTheDocument();
  });

  it("au clic sur Payer, l'écran PIN s'affiche AVANT la réponse du serveur ; erreur → retour au paiement", async () => {
    let reject!: (e: unknown) => void;
    mutateAsync.mockImplementation(() => new Promise((_, r) => { reject = r; }));
    render(<Buy />);
    fireEvent.click(screen.getByLabelText("augmenter Standard"));
    fireEvent.click(screen.getByText(/Continuer/i));
    fireEvent.click(screen.getByRole("button", { name: /Vodacom/i }));
    fireEvent.change(screen.getByLabelText("Numéro Mobile Money"), { target: { value: "0810000000" } });
    fireEvent.click(screen.getByRole("button", { name: /Payer/i }));
    expect(await screen.findByText("Valide avec ton code PIN")).toBeInTheDocument();
    await act(async () => { reject(new Error("réseau")); });
    expect(await screen.findByText(/n'a pas pu être initié/i)).toBeInTheDocument();
  });
```

Les tests existants sur l'écran de succès (« Paiement réussi 🎉 », « Voir les tickets ») restent tels quels : ils doivent continuer à passer.

Run : `npx vitest run src/components/vybe/Buy.test.tsx`
Attendu : FAIL sur les tests nouveaux ou remplacés ; les autres passent.

- [ ] **Step 2 : implémenter dans `Buy.tsx`**

1. Import : `import { parseRetryItems } from "@/lib/checkout-retry";`.

2. Lecture de `?items=`, juste sous `const preselectTier = searchParams.get("tier");` :

```ts
  // « Réessayer » depuis Mes billets : panier complet ?items=catId:qty,... (prioritaire sur ?tier=).
  const retryItems = parseRetryItems(searchParams.get("items"));
```

3. Remplacer l'effet de pré-sélection (le `useEffect` qui suit `const didPreselect = useRef(false);`) par :

```ts
  useEffect(() => {
    if (didPreselect.current || !event) return;
    const wanted: Record<string, number> = Object.keys(retryItems).length
      ? retryItems
      : preselectTier ? { [preselectTier]: 1 } : {};
    if (Object.keys(wanted).length === 0) return;
    didPreselect.current = true;
    const next: Record<string, number> = {};
    for (const [catId, n] of Object.entries(wanted)) {
      const t = event.ticketCategories.find((c) => c.id === catId);
      if (!t) continue;
      const remaining = t.totalStock === null ? Infinity : Math.max(0, t.totalStock - t.soldCount);
      const q = Math.min(n, remaining, t.maxPerOrder);
      if (q >= 1) next[t.id] = q;
    }
    setQty((q) => (Object.keys(q).length ? q : next));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- lecture unique de l'URL au chargement
  }, [event, preselectTier]);
```

(`TicketCategoryDto.maxPerOrder` existe, `src/types/api.ts:154`.)

4. **Supprimer le compteur** :
   - l'état `const [elapsed, setElapsed] = useState(0);` et son commentaire ;
   - l'effet « Compteur de temps écoulé pendant l'attente » (le `setInterval`) ;
   - dans le bloc `wait`, la ligne `const mmss = ...`.

5. À la place de l'effet compteur (donc **avant** les `return` anticipés `if (isPending) ...`, à côté de l'effet « Timeout du polling »), ajouter l'état « Pas reçu ? » :

```ts
  // Au bout de 20 s sans validation : rappeler où retrouver la demande de PIN.
  const [showNoPrompt, setShowNoPrompt] = useState(false);
  useEffect(() => {
    if (step !== "wait") return;
    setShowNoPrompt(false);
    const t = setTimeout(() => setShowNoPrompt(true), 20_000);
    return () => clearTimeout(t);
  }, [step]);
```

6. `submit` : passer à `wait` **avant** l'appel, revenir à `pay` en cas d'erreur. Remplacer le bloc depuis `setSubmitting(true);` jusqu'à la fin du `finally` par :

```ts
    setSubmitting(true);
    setTimedOut(false);
    setStep("wait"); // écran PIN tout de suite : masque les 4-6 s de création de commande
    try {
      const res = await createOrder.mutateAsync({
        items: selected.map(([ticketCategoryId, quantity]) => ({ ticketCategoryId, quantity })),
        operator,
        phoneNumber: normalized,
        idempotencyKey,
      });
      setPaymentRef(res.paymentRef);
    } catch (e) {
      setStep("pay");
      setSubmitError(e instanceof ApiError ? e.userMessage : "Le paiement n'a pas pu être initié. Réessaie.");
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) {
        setIdempotencyKey(crypto.randomUUID());
      }
    } finally {
      setSubmitting(false);
    }
```

(L'ancien `setStep("wait")` après `setPaymentRef` disparaît.)

7. Remplacer tout le bloc `if (step === "wait") { ... }` par :

```tsx
  // ── Étape ATTENTE ────────────────────────────────────────────────────────
  if (step === "wait") {
    const st = status.data?.status;
    const opName = operators.find((o) => o.code === operator)?.name ?? "Mobile Money";
    const requestSent = paymentRef !== null; // le serveur a créé la commande et lancé la demande de PIN
    const backToPay = () => { setPaymentRef(null); setTimedOut(false); setStep("pay"); };
    const continueBtn = (
      <Button onClick={() => navigate("/tickets")} variant="outline" className="rounded-xl w-full">Continuer</Button>
    );
    return (
      <div className="vybe-light font-display bg-white px-5 min-h-[100dvh] grid place-items-center text-center">
        <div className="space-y-5 max-w-xs w-full">
          {(!st || st === "PENDING") && !timedOut && (
            <>
              {/* Animation : téléphone avec anneaux pulsants */}
              <div className="relative w-24 h-24 mx-auto grid place-items-center">
                <span className="absolute inline-flex h-20 w-20 rounded-full bg-primary/20 animate-ping" />
                <span className="absolute inline-flex h-14 w-14 rounded-full bg-primary/10" />
                <Smartphone className="relative w-10 h-10 text-primary" />
              </div>

              <div className="space-y-1">
                <p className="font-display font-bold text-lg">Valide avec ton code PIN</p>
                <p className="text-sm text-muted-foreground">Une demande {opName} arrive sur ton téléphone.</p>
              </div>

              {/* Étapes du paiement */}
              <div className="text-left space-y-2.5 bg-primary/5 rounded-2xl p-4">
                <Step done={requestSent} active={!requestSent} label="Demande de paiement envoyée" />
                <Step active={requestSent} label="En attente de ta validation (PIN)" />
                <Step label="Confirmation du paiement" />
              </div>

              {/* Points qui rebondissent (plus de compteur de secondes) */}
              <div className="flex items-center justify-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-primary animate-bounce" style={{ animationDelay: "-0.3s" }} />
                <span className="w-1.5 h-1.5 rounded-full bg-primary animate-bounce" style={{ animationDelay: "-0.15s" }} />
                <span className="w-1.5 h-1.5 rounded-full bg-primary animate-bounce" />
              </div>

              {showNoPrompt && (
                <p className="text-xs text-muted-foreground bg-muted/60 rounded-xl p-3">
                  Pas reçu la demande ? Ouvre le menu {opName} de ton téléphone pour valider le paiement en attente.
                </p>
              )}

              <p className="text-xs text-muted-foreground">Tu peux fermer cette page, ton billet arrivera dans Mes billets.</p>
              {continueBtn}
            </>
          )}
          {(!st || st === "PENDING") && timedOut && (
            <>
              <p className="text-sm text-muted-foreground">
                Toujours en attente de confirmation. Tu peux fermer cette page, on te préviendra par SMS ou e-mail.
              </p>
              <Button onClick={() => status.refetch()} variant="outline" className="rounded-xl w-full">Vérifier maintenant</Button>
              {continueBtn}
            </>
          )}
          {st === "PAID" && (
            <>
              <CheckCircle2 className="w-14 h-14 text-green-600 mx-auto" />
              <p className="font-display font-bold text-xl">Paiement réussi 🎉</p>
              <p className="text-sm text-muted-foreground">Ton paiement est confirmé et tes billets sont émis.</p>
              <Button onClick={() => navigate("/tickets")} className="bg-gradient-vybe border-0 rounded-xl w-full">Voir les tickets</Button>
            </>
          )}
          {st === "FAILED" && (
            <>
              <AlertTriangle className="w-8 h-8 text-destructive mx-auto" />
              <p className="text-sm text-muted-foreground">Le paiement n'a pas abouti. Si tu as été débité, contacte-nous.</p>
              <Button onClick={backToPay} className="bg-gradient-vybe border-0 rounded-xl w-full">Réessayer</Button>
            </>
          )}
          {st === "EXPIRED" && (
            <>
              <AlertTriangle className="w-8 h-8 text-muted-foreground mx-auto" />
              <p className="text-sm text-muted-foreground">
                Paiement non confirmé à temps. Si tu l'as validé, ton billet arrivera dans Mes billets. Sinon, réessaie.
              </p>
              <Button onClick={backToPay} className="bg-gradient-vybe border-0 rounded-xl w-full">Réessayer</Button>
              {continueBtn}
            </>
          )}
          {st === "REVIEW" && (
            <>
              <p className="text-sm text-muted-foreground">Paiement reçu, vérification en cours. Ton argent n'est pas perdu.</p>
              <Button onClick={() => navigate("/contact")} variant="outline" className="rounded-xl w-full">Contacter le support</Button>
            </>
          )}
        </div>
      </div>
    );
  }
```

Notes :
- Le bloc `PAID` est recopié **à l'identique** de l'existant (PR #43) : ne pas le modifier.
- `operators` est déjà calculé plus haut (`useMemo`), donc utilisable dans le bloc `wait`.
- Les imports `CheckCircle2`, `Loader2`, `Smartphone`, `AlertTriangle` restent utilisés (`Loader2` par `Step` et le bouton « Initiation… »).

- [ ] **Step 3 : lancer les tests**

Run : `npx vitest run src/components/vybe/Buy.test.tsx`
Attendu : PASS, anciens tests compris (succès `PAID`, payload normalisé, garde opérateur/numéro).

- [ ] **Step 4 : commit (si autorisé)**

```bash
npx eslint src/components/vybe/Buy.tsx src/components/vybe/Buy.test.tsx
git add src/components/vybe/Buy.tsx src/components/vybe/Buy.test.tsx
git commit -m "feat(paiement): écran PIN non bloquant (Continuer, EXPIRED, REVIEW, ?items=)"
```

---

### Task 5 : Vérification finale

- [ ] **Step 1 : suite complète, lint, build**

```bash
cd /Users/user/vybeFrontend
npm test 2>&1 | tail -6
npx eslint src
npm run build 2>&1 | tail -5
```

Attendu : tests verts, ESLint sans erreur, build Vite réussi.

- [ ] **Step 2 : contrôle visuel — À FAIRE PAR SAMUEL (n'est pas exécuté par l'exécutant du plan)**

Ce contrôle demande de lancer le back contre une base. L'exécutant ne le fait pas : il le liste pour Samuel.

Procédure pour Samuel :
1. Dans `/Users/user/vybe`, pointer `DATABASE_URL` vers une base de dev **à toi** (pas Neon partagée, pas la prod), puis y appliquer la migration `20261213120000_payment_notification` avec `npx prisma migrate deploy`.
2. Lancer le back (`npm run start:dev`), puis le front (`npm run dev` dans `/Users/user/vybeFrontend`).
3. Vérifier dans le navigateur :
   - Achat : l'écran PIN apparaît tout de suite. « Continuer » mène à *Mes billets*, avec une carte « Paiement en cours ».
   - Carte `EXPIRED` ou `FAILED` : « Réessayer » rouvre l'achat avec le bon panier.
   - Pas de compteur de secondes, et tout est au tutoiement.
   - L'écran de succès « Paiement réussi 🎉 » (PR #43) s'affiche toujours après un paiement confirmé.

Le vrai paiement Mobile Money se teste sur staging (spec §11).

---

## À faire par Samuel (jamais par l'exécutant du plan)

La liste complète et ordonnée (contrôle visuel sur ta base de dev, Git, staging, production, points hors code) est dans le plan back, section « À faire par Samuel » : `docs/superpowers/plans/2026-12-13-paiement-non-bloquant-back.md`. Elle vaut pour les deux dépôts.

Côté front, ce qui te revient :
- pousser `feat/paiement-non-bloquant` et ouvrir la PR (ne pas la fusionner avant le test staging) ;
- déployer le front **en même temps** que le back, en staging puis en prod : sans le back, `/me/checkouts` répond 404 et le statut `EXPIRED` n'existe pas.
