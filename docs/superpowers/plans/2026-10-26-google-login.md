# Google Login Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ajouter « Se connecter avec Google » au backend : un endpoint `POST /auth/google` qui vérifie un ID token Google, connecte un compte existant (ou le crée), et renvoie la même paire JWT que le login classique.

**Architecture :** Flux *front→jeton / back→vérif* (pas de redirection ni de session). Le SDK `google-auth-library` est isolé dans un `GoogleAuthService` dédié (comme `SmsService`/`MailService` wrappent Twilio/SendGrid). `AuthService.googleLogin` orchestre la logique métier (rapprochement par email vérifié, création, garde-fous), puis réutilise `signToken`. Le contrôleur pose le refresh cookie exactement comme `/auth/login`.

**Tech Stack :** NestJS, TypeScript, Prisma (Postgres/Neon), `google-auth-library`, Jest.

## Global Constraints

- Commentaires et messages d'erreur **en français** (convention repo).
- `signToken({ sub, role })` renvoie `{ accessToken, refreshToken }` ; le contrôleur renvoie `{ accessToken }` et pose le refresh via `setRefreshCookie` (jamais exposé au JS).
- Messages d'auth **génériques** (anti-énumération) — réutiliser « Identifiants invalides » pour les rejets de compte.
- Lint : **ne jamais** valider via `npm run lint` (= `eslint --fix`, reformate en masse) ; vérifier avec `npx eslint <chemin>` **sans** `--fix`.
- Git : branche de feature dédiée `feat/google-login`, **pas** de commit sur `main` ; **pas** de ligne `Co-Authored-By` (règle CLAUDE.md). L'utilisateur pousse lui-même.
- Tests : `moduleNameMapper` résout `src/...`. Lancer un fichier : `npx jest <chemin>`.

---

## ⚠️ Actions manuelles (hors Claude) — à faire par l'utilisateur

Ces points **ne peuvent pas** être exécutés par l'agent et conditionnent la mise en service réelle :

1. **Google Cloud Console** — créer un *OAuth 2.0 Client ID* de type **Web application** :
   - Écran de consentement OAuth configuré (nom app, email support).
   - *Authorized JavaScript origins* : le domaine Vercel du front **et** `http://localhost:5173` (ou le port Vite réel) pour le dev.
   - Récupérer la valeur du **Client ID** → c'est `GOOGLE_CLIENT_ID`.
2. **Variables d'env** — ajouter `GOOGLE_CLIENT_ID` dans : `.env` local, Render **staging**, Render **prod**. (Secrets → l'agent ne les écrit pas.) Le front aura besoin de la **même** valeur en variable publique Vite.
3. **Migration sur base Neon partagée** — la création de migration (Task 1) touche la base. ⚠️ **Piège connu** : la base peut être partagée entre branches. Avant : `npx prisma migrate status`. Superviser `migrate dev`, réconcilier le ledger manuellement si désync. **Ne pas lancer à l'aveugle.**
4. **Déploiement front + back ensemble** — le bouton Google du repo `vybeFrontend` doit être livré de pair ; sans lui, l'endpoint existe mais n'est appelé par personne.

## ❓ Incertitudes / points à valider

- **Vérif end-to-end impossible sans l'étape 1/2.** Les tests unitaires **mockent** `GoogleAuthService`/`google-auth-library` et passent sans `GOOGLE_CLIENT_ID`. Le vrai aller-retour (token Google réel) ne se teste qu'une fois la console + le front prêts.
- **Champs nom/photo optionnels** : certains comptes Google ne renvoient pas `given_name`/`family_name`/`picture` → `firstName?`/`lastName?`/`picture?` optionnels. `User.firstname`/`lastname`/`avatarUrl` sont déjà `String?`. OK.
- **Course concurrente (P2002)** : deux `POST /auth/google` simultanés pour un email neuf pourraient se télescoper sur la création. Traité en option (Task 3, étape finale) via `try/catch` + re-lecture. Flaggé comme durcissement, pas bloquant pour la V1.
- **Multi-client-id (web + futur mobile)** : V1 = un seul `GOOGLE_CLIENT_ID`. Si besoin plus tard, `audience` accepte un tableau.

---

## File Structure

- `prisma/schema.prisma` (modify) — ajout `googleId String? @unique` sur `User` + migration générée.
- `src/auth/google-auth.service.ts` (create) — wrapper `google-auth-library` ; expose `verifyIdToken(idToken): Promise<GoogleProfile>` et le type `GoogleProfile`.
- `src/auth/google-auth.service.spec.ts` (create) — tests du wrapper (SDK mocké).
- `src/auth/auth.service.ts` (modify) — injecte `GoogleAuthService` ; ajoute `googleLogin(idToken)`.
- `src/auth/auth.service.spec.ts` (modify) — ajoute le provider `GoogleAuthService` mocké + `user.create` au mock prisma ; describe `googleLogin`.
- `src/auth/dto/google-login.dto.ts` (create) — `GoogleLoginDto { idToken }`.
- `src/auth/auth.controller.ts` (modify) — route `POST /auth/google`.
- `src/auth/auth.controller.spec.ts` (modify) — test de la route google.
- `src/auth/auth.module.ts` (modify) — `GoogleAuthService` dans `providers`.

---

## Task 1 : Champ `googleId` + migration Prisma

**Files:**
- Modify: `prisma/schema.prisma` (modèle `User`)
- Migration: `prisma/migrations/<timestamp>_add_google_id/`

**Interfaces:**
- Produces: colonne `User.googleId String? @unique` + `User.googleId` dans le client Prisma généré (consommé par Task 3).

- [ ] **Step 1 : Ajouter le champ au modèle `User`**

Dans `prisma/schema.prisma`, sous le bloc `model User`, à côté de `phone` :

```prisma
  googleId   String?    @unique
```

- [ ] **Step 2 : Vérifier l'état des migrations (base partagée)**

Run: `npx prisma migrate status`
Expected: état cohérent (« Database schema is up to date » ou liste des migrations appliquées). Si désynchronisation → **s'arrêter et réconcilier** avant de continuer (voir action manuelle 3).

- [ ] **Step 3 : Créer et appliquer la migration**

Run: `npx prisma migrate dev --name add_google_id`
Expected: migration créée dans `prisma/migrations/`, appliquée, client régénéré sans erreur.

- [ ] **Step 4 : Vérifier la compilation du client Prisma**

Run: `npx tsc --noEmit`
Expected: pas d'erreur TypeScript (le type `User` expose désormais `googleId`).

- [ ] **Step 5 : Commit**

```bash
git add prisma/schema.prisma prisma/migrations
git commit -m "feat(auth): ajoute User.googleId pour la connexion Google"
```

---

## Task 2 : `GoogleAuthService` (wrapper de vérification)

**Files:**
- Create: `src/auth/google-auth.service.ts`
- Test: `src/auth/google-auth.service.spec.ts`
- Dépendance : `google-auth-library`

**Interfaces:**
- Produces (consommé par Task 3) :
  - `interface GoogleProfile { googleId: string; email: string; emailVerified: boolean; firstName?: string; lastName?: string; picture?: string }`
  - `GoogleAuthService.verifyIdToken(idToken: string): Promise<GoogleProfile>` — lève `UnauthorizedException('Connexion Google invalide.')` si le token est invalide/incomplet.
- Consumes : `ConfigService.get('GOOGLE_CLIENT_ID')`.

- [ ] **Step 1 : Installer la dépendance**

Run: `npm install google-auth-library`
Expected: ajoutée à `package.json`.

- [ ] **Step 2 : Écrire le test (SDK mocké)**

Créer `src/auth/google-auth.service.spec.ts` :

```ts
import { Test, TestingModule } from '@nestjs/testing';
import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';
import { GoogleAuthService } from './google-auth.service';

jest.mock('google-auth-library');

const mockVerifyIdToken = jest.fn();
(OAuth2Client as unknown as jest.Mock).mockImplementation(() => ({
  verifyIdToken: mockVerifyIdToken,
}));

describe('GoogleAuthService', () => {
  let service: GoogleAuthService;

  beforeEach(async () => {
    mockVerifyIdToken.mockReset();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GoogleAuthService,
        { provide: ConfigService, useValue: { get: () => 'client-id-test' } },
      ],
    }).compile();
    service = module.get(GoogleAuthService);
  });

  it('mappe un payload Google valide vers GoogleProfile', async () => {
    mockVerifyIdToken.mockResolvedValue({
      getPayload: () => ({
        sub: 'g-123',
        email: 'jean@gmail.com',
        email_verified: true,
        given_name: 'Jean',
        family_name: 'Dupont',
        picture: 'http://img/p.png',
      }),
    });

    const profile = await service.verifyIdToken('token-ok');

    expect(profile).toEqual({
      googleId: 'g-123',
      email: 'jean@gmail.com',
      emailVerified: true,
      firstName: 'Jean',
      lastName: 'Dupont',
      picture: 'http://img/p.png',
    });
  });

  it('lève UnauthorizedException si verifyIdToken échoue', async () => {
    mockVerifyIdToken.mockRejectedValue(new Error('invalid'));
    await expect(service.verifyIdToken('bad')).rejects.toThrow(
      UnauthorizedException,
    );
  });

  it('lève UnauthorizedException si le payload est incomplet', async () => {
    mockVerifyIdToken.mockResolvedValue({ getPayload: () => undefined });
    await expect(service.verifyIdToken('empty')).rejects.toThrow(
      UnauthorizedException,
    );
  });
});
```

- [ ] **Step 3 : Lancer le test → échec attendu**

Run: `npx jest src/auth/google-auth.service.spec.ts`
Expected: FAIL (« Cannot find module './google-auth.service' »).

- [ ] **Step 4 : Implémenter le service**

Créer `src/auth/google-auth.service.ts` :

```ts
import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client } from 'google-auth-library';

// Profil normalisé extrait de l'ID token Google, consommé par AuthService.
export interface GoogleProfile {
  googleId: string;
  email: string;
  emailVerified: boolean;
  firstName?: string;
  lastName?: string;
  picture?: string;
}

@Injectable()
export class GoogleAuthService {
  private readonly logger = new Logger(GoogleAuthService.name);
  private readonly client: OAuth2Client;
  private readonly clientId: string;

  constructor(private readonly config: ConfigService) {
    this.clientId = this.config.get<string>('GOOGLE_CLIENT_ID') ?? '';
    if (!this.clientId) {
      this.logger.warn('GOOGLE_CLIENT_ID absent : la connexion Google échouera.');
    }
    this.client = new OAuth2Client(this.clientId);
  }

  // Vérifie signature + audience + expiration du token côté Google, puis
  // normalise le payload. Toute erreur devient un 401 générique.
  async verifyIdToken(idToken: string): Promise<GoogleProfile> {
    let ticket;
    try {
      ticket = await this.client.verifyIdToken({
        idToken,
        audience: this.clientId,
      });
    } catch {
      throw new UnauthorizedException('Connexion Google invalide.');
    }

    const payload = ticket.getPayload();
    if (!payload || !payload.sub || !payload.email) {
      throw new UnauthorizedException('Connexion Google invalide.');
    }

    return {
      googleId: payload.sub,
      email: payload.email,
      emailVerified: payload.email_verified === true,
      firstName: payload.given_name,
      lastName: payload.family_name,
      picture: payload.picture,
    };
  }
}
```

- [ ] **Step 5 : Lancer le test → succès attendu**

Run: `npx jest src/auth/google-auth.service.spec.ts`
Expected: PASS (3 tests).

- [ ] **Step 6 : Lint (sans --fix)**

Run: `npx eslint src/auth/google-auth.service.ts src/auth/google-auth.service.spec.ts`
Expected: pas d'erreur.

- [ ] **Step 7 : Commit**

```bash
git add src/auth/google-auth.service.ts src/auth/google-auth.service.spec.ts package.json package-lock.json
git commit -m "feat(auth): ajoute GoogleAuthService (vérif ID token Google)"
```

---

## Task 3 : `AuthService.googleLogin` (logique métier)

**Files:**
- Modify: `src/auth/auth.service.ts`
- Test: `src/auth/auth.service.spec.ts`

**Interfaces:**
- Consumes : `GoogleAuthService.verifyIdToken` (Task 2), `prisma.user.{findUnique,update,create}`, `signToken` (privé existant), `$Enums.Role.USER`.
- Produces (consommé par Task 4) : `AuthService.googleLogin(idToken: string): Promise<{ accessToken: string; refreshToken: string }>`.

- [ ] **Step 1 : Étendre le harnais de test existant**

Dans `src/auth/auth.service.spec.ts`, modifier le setup :

1. Ajouter l'import en tête : `import { GoogleAuthService } from './google-auth.service';`
2. Ajouter `create: jest.fn()` au mock `prisma.user` (déclaration du type `prisma` **et** objet `prisma = { ... }` dans `beforeEach`) :

```ts
    prisma = {
      user: { findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
      usedToken: { findUnique: jest.fn(), create: jest.fn() },
      agent: { findUnique: jest.fn(), update: jest.fn() },
      $transaction: jest.fn(),
    };
```

3. Déclarer et instancier un mock du vérificateur Google, et l'ajouter aux providers :

```ts
  let googleAuth: { verifyIdToken: jest.Mock };
```

Dans `beforeEach`, avant `Test.createTestingModule` :

```ts
    googleAuth = { verifyIdToken: jest.fn() };
```

Et dans la liste `providers`, ajouter :

```ts
        { provide: GoogleAuthService, useValue: googleAuth },
```

- [ ] **Step 2 : Écrire les tests `googleLogin`**

Ajouter ce `describe` dans `src/auth/auth.service.spec.ts` (à l'intérieur du `describe('AuthService', ...)`). Il réutilise `makeUser` et le fait que `jwt.sign` renvoie `'signed-jwt'`.

```ts
  describe('googleLogin', () => {
    const profile = {
      googleId: 'g-123',
      email: 'jean@gmail.com',
      emailVerified: true,
      firstName: 'Jean',
      lastName: 'Dupont',
      picture: 'http://img/p.png',
    };

    it('rejette un email Google non vérifié', async () => {
      googleAuth.verifyIdToken.mockResolvedValue({
        ...profile,
        emailVerified: false,
      });
      await expect(service.googleLogin('tok')).rejects.toThrow(
        UnauthorizedException,
      );
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });

    it('chemin rapide : compte déjà lié par googleId', async () => {
      googleAuth.verifyIdToken.mockResolvedValue(profile);
      prisma.user.findUnique.mockResolvedValueOnce(
        makeUser({ id: 'u-1', googleId: 'g-123' }),
      );

      const res = await service.googleLogin('tok');

      expect(res).toEqual({ accessToken: 'signed-jwt', refreshToken: 'signed-jwt' });
      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('rapprochement : email existant → lie le googleId', async () => {
      googleAuth.verifyIdToken.mockResolvedValue(profile);
      prisma.user.findUnique
        .mockResolvedValueOnce(null) // par googleId
        .mockResolvedValueOnce(
          makeUser({ id: 'u-2', email: 'jean@gmail.com', firstname: null, lastname: null, avatarUrl: null }),
        ); // par email
      prisma.user.update.mockResolvedValue(makeUser({ id: 'u-2' }));

      const res = await service.googleLogin('tok');

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: 'u-2' },
        data: {
          googleId: 'g-123',
          firstname: 'Jean',
          lastname: 'Dupont',
          avatarUrl: 'http://img/p.png',
        },
      });
      expect(prisma.user.create).not.toHaveBeenCalled();
      expect(res.accessToken).toBe('signed-jwt');
    });

    it('création : email inconnu → nouveau compte USER sans mot de passe', async () => {
      googleAuth.verifyIdToken.mockResolvedValue(profile);
      prisma.user.findUnique
        .mockResolvedValueOnce(null) // googleId
        .mockResolvedValueOnce(null); // email
      prisma.user.create.mockResolvedValue(makeUser({ id: 'u-3', role: 'USER' }));

      const res = await service.googleLogin('tok');

      expect(prisma.user.create).toHaveBeenCalledWith({
        data: {
          email: 'jean@gmail.com',
          emailVerified: true,
          googleId: 'g-123',
          firstname: 'Jean',
          lastname: 'Dupont',
          avatarUrl: 'http://img/p.png',
          role: $Enums.Role.USER,
        },
      });
      expect(res.accessToken).toBe('signed-jwt');
    });

    it('rejette un compte soft-deleté lié par googleId', async () => {
      googleAuth.verifyIdToken.mockResolvedValue(profile);
      prisma.user.findUnique.mockResolvedValueOnce(
        makeUser({ id: 'u-4', googleId: 'g-123', isValid: false }),
      );
      await expect(service.googleLogin('tok')).rejects.toThrow(
        UnauthorizedException,
      );
    });

    it('rejette un compte soft-deleté trouvé par email (pas de lien écrit)', async () => {
      googleAuth.verifyIdToken.mockResolvedValue(profile);
      prisma.user.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(makeUser({ id: 'u-5', isValid: false }));
      await expect(service.googleLogin('tok')).rejects.toThrow(
        UnauthorizedException,
      );
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });
```

- [ ] **Step 3 : Lancer les tests → échec attendu**

Run: `npx jest src/auth/auth.service.spec.ts -t "googleLogin"`
Expected: FAIL (« service.googleLogin is not a function »).

- [ ] **Step 4 : Implémenter `googleLogin`**

Dans `src/auth/auth.service.ts` :

1. Importer le service en tête : `import { GoogleAuthService } from './google-auth.service';`
2. Ajouter au constructeur (après `OtpService`) : `private readonly googleAuth: GoogleAuthService,`
3. Ajouter la méthode (après `login` par exemple) :

```ts
  // ─── Connexion Google (flux front→jeton / back→vérif) ─────────────────────────
  async googleLogin(idToken: string) {
    const profile = await this.googleAuth.verifyIdToken(idToken);

    // On ne lie/crée jamais sur un email Google non vérifié.
    if (!profile.emailVerified) {
      throw new UnauthorizedException('Adresse Google non vérifiée.');
    }

    // a. Compte déjà lié par googleId.
    const byGoogleId = await this.prisma.user.findUnique({
      where: { googleId: profile.googleId },
    });
    if (byGoogleId) {
      if (!byGoogleId.isValid) {
        throw new UnauthorizedException('Identifiants invalides');
      }
      return this.signToken({ sub: byGoogleId.id, role: byGoogleId.role });
    }

    // b. Rapprochement automatique par email (vérifié des deux côtés).
    const byEmail = await this.prisma.user.findUnique({
      where: { email: profile.email },
    });
    if (byEmail) {
      if (!byEmail.isValid) {
        throw new UnauthorizedException('Identifiants invalides');
      }
      // On ne remplit que les champs vides : jamais écraser une saisie utilisateur.
      const linked = await this.prisma.user.update({
        where: { id: byEmail.id },
        data: {
          googleId: profile.googleId,
          firstname: byEmail.firstname ?? profile.firstName,
          lastname: byEmail.lastname ?? profile.lastName,
          avatarUrl: byEmail.avatarUrl ?? profile.picture,
        },
      });
      return this.signToken({ sub: linked.id, role: linked.role });
    }

    // c. Création d'un compte Google-only (sans mot de passe).
    const created = await this.prisma.user.create({
      data: {
        email: profile.email,
        emailVerified: true,
        googleId: profile.googleId,
        firstname: profile.firstName,
        lastname: profile.lastName,
        avatarUrl: profile.picture,
        role: $Enums.Role.USER,
      },
    });
    return this.signToken({ sub: created.id, role: created.role });
  }
```

- [ ] **Step 5 : Lancer les tests → succès attendu**

Run: `npx jest src/auth/auth.service.spec.ts`
Expected: PASS (tous les tests du fichier, dont les 6 nouveaux `googleLogin`).

- [ ] **Step 6 : (Optionnel — durcissement course P2002)**

Si tu veux couvrir la création concurrente, encadrer le `create` de l'étape c :

```ts
    try {
      const created = await this.prisma.user.create({ /* data ci-dessus */ });
      return this.signToken({ sub: created.id, role: created.role });
    } catch (e) {
      // Course : un autre appel a créé le compte entre-temps (contrainte unique).
      if (e?.code === 'P2002') {
        const again = await this.prisma.user.findUnique({
          where: { googleId: profile.googleId },
        });
        if (again?.isValid) {
          return this.signToken({ sub: again.id, role: again.role });
        }
      }
      throw e;
    }
```

(Ajouter alors un test avec `prisma.user.create.mockRejectedValue({ code: 'P2002' })` puis un `findUnique` renvoyant le user. Non bloquant pour la V1.)

- [ ] **Step 7 : Lint + commit**

```bash
npx eslint src/auth/auth.service.ts src/auth/auth.service.spec.ts
git add src/auth/auth.service.ts src/auth/auth.service.spec.ts
git commit -m "feat(auth): googleLogin (rapprochement par email + création)"
```

---

## Task 4 : DTO + endpoint + câblage module

**Files:**
- Create: `src/auth/dto/google-login.dto.ts`
- Modify: `src/auth/auth.controller.ts`
- Modify: `src/auth/auth.module.ts`
- Test: `src/auth/auth.controller.spec.ts`

**Interfaces:**
- Consumes : `AuthService.googleLogin` (Task 3), `setRefreshCookie` (existant dans le contrôleur), `GoogleAuthService` (Task 2).
- Produces : route publique `POST /auth/google` body `{ idToken }` → `{ accessToken }` + cookie `vybe_refresh`.

- [ ] **Step 1 : Créer le DTO**

Créer `src/auth/dto/google-login.dto.ts` :

```ts
import { IsString, IsNotEmpty } from 'class-validator';

// ID token Google (JWT signé par Google) transmis par le front.
export class GoogleLoginDto {
  @IsString()
  @IsNotEmpty({ message: 'Jeton Google requis' })
  idToken: string;
}
```

- [ ] **Step 2 : Enregistrer `GoogleAuthService` dans le module**

Dans `src/auth/auth.module.ts` :
1. Importer : `import { GoogleAuthService } from './google-auth.service';`
2. Ajouter `GoogleAuthService` au tableau `providers` :

```ts
  providers: [AuthService, JwtStrategy, JwtAuthGuard, GoogleAuthService],
```

- [ ] **Step 3 : Écrire le test de la route**

Dans `src/auth/auth.controller.spec.ts`, ajouter un test qui vérifie que la route délègue au service et pose le cookie. (Le spec mocke déjà `AuthService` via `{ provide: AuthService, useValue: {} }` — remplacer par un mock avec `googleLogin`, ou étendre le mock existant.)

```ts
  it('POST /auth/google délègue à googleLogin et pose le refresh cookie', async () => {
    const googleLogin = jest
      .fn()
      .mockResolvedValue({ accessToken: 'acc', refreshToken: 'ref' });
    (controller as any).authService.googleLogin = googleLogin;

    const res = { cookie: jest.fn() } as any;
    const out = await controller.google({ idToken: 'tok' }, res);

    expect(googleLogin).toHaveBeenCalledWith('tok');
    expect(res.cookie).toHaveBeenCalled(); // setRefreshCookie
    expect(out).toEqual({ accessToken: 'acc' });
  });
```

> Si le mock `AuthService` du spec est `{}`, s'assurer que `controller.authService` est accessible ; sinon adapter le provider du spec pour exposer `googleLogin: jest.fn()`.

- [ ] **Step 4 : Lancer le test → échec attendu**

Run: `npx jest src/auth/auth.controller.spec.ts -t "google"`
Expected: FAIL (`controller.google is not a function`).

- [ ] **Step 5 : Ajouter la route au contrôleur**

Dans `src/auth/auth.controller.ts` :
1. Importer : `import { GoogleLoginDto } from './dto/google-login.dto';`
2. Ajouter la route (même limite de throttle que `/auth/login`, même pose de cookie) :

```ts
  // Connexion Google : le front envoie l'ID token, le back le vérifie.
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('google')
  async google(
    @Body() dto: GoogleLoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.authService.googleLogin(dto.idToken);
    setRefreshCookie(res, tokens.refreshToken);
    // Le refresh token ne vit que dans le cookie httpOnly : jamais exposé au JS.
    return { accessToken: tokens.accessToken };
  }
```

- [ ] **Step 6 : Lancer le test → succès attendu**

Run: `npx jest src/auth/auth.controller.spec.ts`
Expected: PASS.

- [ ] **Step 7 : Suite complète + lint**

Run: `npx jest src/auth`
Expected: PASS (tous les specs auth).

Run: `npx eslint src/auth/dto/google-login.dto.ts src/auth/auth.controller.ts src/auth/auth.module.ts src/auth/auth.controller.spec.ts`
Expected: pas d'erreur.

- [ ] **Step 8 : Build de contrôle**

Run: `npm run build`
Expected: build réussi.

- [ ] **Step 9 : Commit**

```bash
git add src/auth/dto/google-login.dto.ts src/auth/auth.controller.ts src/auth/auth.module.ts src/auth/auth.controller.spec.ts
git commit -m "feat(auth): endpoint POST /auth/google"
```

---

## Vérification finale (après les 4 tasks)

- [ ] `npx jest src` — suite verte.
- [ ] `npm run build` — OK.
- [ ] `npx eslint src/auth` (sans `--fix`) — OK.
- [ ] Mettre à jour `CLAUDE.md` (section Config + un court paragraphe « Connexion Google » dans l'architecture auth) et la **checklist de déploiement** (ajout `GOOGLE_CLIENT_ID`).
- [ ] Rappeler à l'utilisateur les **actions manuelles** (console Google, env vars Render, front).
