import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import sgMail from '@sendgrid/mail';
import { ConfigService } from '@nestjs/config';
import type { PaymentEmail } from 'src/payments/payment-notification-text';

export interface PaymentReviewAlert {
  paymentRef: string;
  providerTxnId: string | null;
  amount: number;
  currency: string;
  buyerId: string;
  buyerIdentifier: string;
  eventTitle: string;
  categories: string;
  reason: string;
}

// Échappement HTML (titres d'événements saisis par les organisateurs).
const escapeHtmlText = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export interface ModerationEmailParams {
  to: string;
  title: string;
  description: string;
  startDate: Date;
  endDate: Date;
  location: string;
  gpsLat: number | null;
  gpsLng: number | null;
  category: string;
  dressCode: string | null;
  purchaseDeadline: Date;
  creatorLabel: string;
  posterUrl: string | null;
  totalCapacity: number | null;
  ticketCategories: {
    name: string;
    price: number;
    ticketDesignUrl: string;
    totalStock: number | null;
  }[];
  approveUrl: string;
  rejectUrl: string;
}

@Injectable()
export class MailService {
  private logger = new Logger(MailService.name);

  constructor(private readonly config: ConfigService) {
    sgMail.setApiKey(this.config.get<string>('SENDGRID_API_KEY')!);
  }

  async sendOtp(to: string, otp: string, expiresInMinutes = 10): Promise<void> {
    const msg = {
      to,
      from: {
        email: process.env.SENDGRID_FROM_EMAIL!,
        name: process.env.SENDGRID_FROM_NAME || 'Vybe Team',
      },
      subject: 'Votre code de vérification Vybe',
      text: `Votre code de vérification Vybe est : ${otp}. Il expire dans ${expiresInMinutes} minutes.`,
      html: `
<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>Vybe – Vérification</title>
</head>
<body style="margin:0;padding:0;background-color:#0d0d0d;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#0d0d0d;padding:40px 0;">
    <tr>
      <td align="center">
        <table width="560" cellpadding="0" cellspacing="0" style="background-color:#141414;border-radius:16px;overflow:hidden;box-shadow:0 8px 40px rgba(0,0,0,0.6);">
          
          <!-- HEADER avec dégradé -->
          <tr>
            <td align="center" style="background:linear-gradient(135deg,#7B2FF7,#F107A3);padding:40px 40px 32px;">
              <!-- Logo SVG inline -->
              <svg width="120" height="48" viewBox="0 0 300 100" xmlns="http://www.w3.org/2000/svg">
                <text x="10" y="78" font-family="Arial Black, sans-serif" font-size="88" font-weight="900"
                  fill="white" letter-spacing="-2">Vybe</text>
                <!-- Smile arrow -->
                <path d="M 30 88 Q 155 115 270 88" stroke="white" stroke-width="5" fill="none" stroke-linecap="round"/>
                <polygon points="265,82 275,88 263,94" fill="white"/>
              </svg>
              <p style="color:rgba(255,255,255,0.85);font-size:14px;margin:12px 0 0;letter-spacing:1px;text-transform:uppercase;">
                L'expérience événementielle réinventée
              </p>
            </td>
          </tr>

          <!-- BODY -->
          <tr>
            <td style="padding:40px 48px 32px;">
              <h1 style="color:#ffffff;font-size:22px;font-weight:700;margin:0 0 12px;">
                Vérifiez votre identité
              </h1>
              <p style="color:#aaaaaa;font-size:15px;line-height:1.7;margin:0 0 32px;">
                Utilisez le code ci-dessous pour confirmer votre accès à Vybe. 
                Ce code est valable pendant <strong style="color:#ffffff;">${expiresInMinutes} minutes</strong>.
              </p>

              <!-- OTP BOX -->
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:32px;">
                <tr>
                  <td align="center">
                    <div style="display:inline-block;background:linear-gradient(135deg,#7B2FF7,#F107A3);border-radius:12px;padding:2px;">
                      <div style="background:#1e1e1e;border-radius:10px;padding:20px 48px;">
                        <span style="font-size:42px;font-weight:900;letter-spacing:12px;color:#ffffff;font-family:'Courier New',monospace;">
                          ${otp}
                        </span>
                      </div>
                    </div>
                  </td>
                </tr>
              </table>

              <!-- WARNING -->
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:32px;">
                <tr>
                  <td style="background:#1e1e1e;border-left:3px solid #F107A3;border-radius:0 8px 8px 0;padding:14px 18px;">
                    <p style="color:#888888;font-size:13px;margin:0;line-height:1.6;">
                      🔒 <strong style="color:#cccccc;">Ne partagez jamais ce code.</strong> 
                      L'équipe Vybe ne vous demandera jamais votre code de vérification.
                    </p>
                  </td>
                </tr>
              </table>

              <p style="color:#555555;font-size:13px;line-height:1.6;margin:0;">
                Si vous n'êtes pas à l'origine de cette demande, ignorez simplement cet email. 
                Votre compte reste sécurisé.
              </p>
            </td>
          </tr>

          <!-- FOOTER -->
          <tr>
            <td style="background:#0d0d0d;padding:24px 48px;border-top:1px solid #222222;">
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td>
                    <p style="color:#444444;font-size:12px;margin:0;line-height:1.6;">
                      © ${new Date().getFullYear()} Vybe · Tous droits réservés<br/>
                      <a href="#" style="color:#7B2FF7;text-decoration:none;">Politique de confidentialité</a>
                      &nbsp;·&nbsp;
                      <a href="#" style="color:#7B2FF7;text-decoration:none;">Nous contacter</a>
                    </p>
                  </td>
                  <td align="right">
                    <p style="color:#333333;font-size:11px;margin:0;font-style:italic;">
                      Vivez chaque moment.
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
    `,
    };

    try {
      await sgMail.send(msg);
      this.logger.log(`OTP envoyé à ${to}`);
    } catch (error) {
      this.logger.error(
        `Erreur lors de l'envoi de l'OTP à ${to}: ${error.message}`,
      );
      throw new InternalServerErrorException(
        "Impossible d'envoyer le code de vérification. Veuillez réessayer plus tard.",
      );
    }
  }

  async sendAccountDeletionOtp(
    to: string,
    otp: string,
    expiresInMinutes = 10,
  ): Promise<void> {
    const intro =
      'Voici le code de sécurité que vous devez saisir pour poursuivre le processus de suppression de votre compte. ' +
      "Sachez qu'après avoir supprimé votre compte, il restera stocké en base de données pendant un délai de deux semaines, " +
      'pour vous permettre de revenir en arrière si vous le souhaitez.';

    const msg = {
      to,
      from: {
        email: process.env.SENDGRID_FROM_EMAIL!,
        name: process.env.SENDGRID_FROM_NAME || 'Vybe Team',
      },
      subject: 'Suppression de votre compte Vybe',
      text: `${intro} Votre code de sécurité : ${otp}. Il expire dans ${expiresInMinutes} minutes.`,
      html: `
<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>Vybe – Suppression de compte</title>
</head>
<body style="margin:0;padding:0;background-color:#0d0d0d;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#0d0d0d;padding:40px 0;">
    <tr>
      <td align="center">
        <table width="560" cellpadding="0" cellspacing="0" style="background-color:#141414;border-radius:16px;overflow:hidden;box-shadow:0 8px 40px rgba(0,0,0,0.6);">

          <!-- HEADER avec dégradé -->
          <tr>
            <td align="center" style="background:linear-gradient(135deg,#7B2FF7,#F107A3);padding:40px 40px 32px;">
              <svg width="120" height="48" viewBox="0 0 300 100" xmlns="http://www.w3.org/2000/svg">
                <text x="10" y="78" font-family="Arial Black, sans-serif" font-size="88" font-weight="900"
                  fill="white" letter-spacing="-2">Vybe</text>
                <path d="M 30 88 Q 155 115 270 88" stroke="white" stroke-width="5" fill="none" stroke-linecap="round"/>
                <polygon points="265,82 275,88 263,94" fill="white"/>
              </svg>
              <p style="color:rgba(255,255,255,0.85);font-size:14px;margin:12px 0 0;letter-spacing:1px;text-transform:uppercase;">
                L'expérience événementielle réinventée
              </p>
            </td>
          </tr>

          <!-- BODY -->
          <tr>
            <td style="padding:40px 48px 32px;">
              <h1 style="color:#ffffff;font-size:22px;font-weight:700;margin:0 0 12px;">
                Confirmez la suppression de votre compte
              </h1>
              <p style="color:#aaaaaa;font-size:15px;line-height:1.7;margin:0 0 32px;">
                ${intro}
                Ce code est valable pendant <strong style="color:#ffffff;">${expiresInMinutes} minutes</strong>.
              </p>

              <!-- OTP BOX -->
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:32px;">
                <tr>
                  <td align="center">
                    <div style="display:inline-block;background:linear-gradient(135deg,#7B2FF7,#F107A3);border-radius:12px;padding:2px;">
                      <div style="background:#1e1e1e;border-radius:10px;padding:20px 48px;">
                        <span style="font-size:42px;font-weight:900;letter-spacing:12px;color:#ffffff;font-family:'Courier New',monospace;">
                          ${otp}
                        </span>
                      </div>
                    </div>
                  </td>
                </tr>
              </table>

              <!-- WARNING -->
              <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:32px;">
                <tr>
                  <td style="background:#1e1e1e;border-left:3px solid #F107A3;border-radius:0 8px 8px 0;padding:14px 18px;">
                    <p style="color:#888888;font-size:13px;margin:0;line-height:1.6;">
                      🔒 <strong style="color:#cccccc;">Ne partagez jamais ce code.</strong>
                      L'équipe Vybe ne vous demandera jamais votre code de sécurité.
                    </p>
                  </td>
                </tr>
              </table>

              <p style="color:#555555;font-size:13px;line-height:1.6;margin:0;">
                Si vous n'êtes pas à l'origine de cette demande, ignorez simplement cet email
                et changez votre mot de passe. Votre compte reste sécurisé.
              </p>
            </td>
          </tr>

          <!-- FOOTER -->
          <tr>
            <td style="background:#0d0d0d;padding:24px 48px;border-top:1px solid #222222;">
              <table width="100%" cellpadding="0" cellspacing="0">
                <tr>
                  <td>
                    <p style="color:#444444;font-size:12px;margin:0;line-height:1.6;">
                      © ${new Date().getFullYear()} Vybe · Tous droits réservés<br/>
                      <a href="#" style="color:#7B2FF7;text-decoration:none;">Politique de confidentialité</a>
                      &nbsp;·&nbsp;
                      <a href="#" style="color:#7B2FF7;text-decoration:none;">Nous contacter</a>
                    </p>
                  </td>
                  <td align="right">
                    <p style="color:#333333;font-size:11px;margin:0;font-style:italic;">
                      Vivez chaque moment.
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

        </table>
      </td>
    </tr>
  </table>
</body>
</html>
    `,
    };

    try {
      await sgMail.send(msg);
      this.logger.log(`Code de suppression de compte envoyé à ${to}`);
    } catch (error) {
      this.logger.error(
        `Erreur lors de l'envoi du code de suppression à ${to}: ${error.message}`,
      );
      throw new InternalServerErrorException(
        "Impossible d'envoyer le code de sécurité. Veuillez réessayer plus tard.",
      );
    }
  }

  async sendEventModerationEmail(params: ModerationEmailParams): Promise<void> {
    const fmt = (d: Date) => d.toLocaleString('fr-FR');
    const gps =
      params.gpsLat != null && params.gpsLng != null
        ? `${params.gpsLat}, ${params.gpsLng}`
        : '—';

    const ticketsRows = params.ticketCategories
      .map(
        (t) => `
        <tr>
          <td style="padding:8px 12px;color:#ddd;border-bottom:1px solid #222;">${t.name}</td>
          <td style="padding:8px 12px;color:#ddd;border-bottom:1px solid #222;">${t.price} USD</td>
          <td style="padding:8px 12px;color:#ddd;border-bottom:1px solid #222;">${t.totalStock == null ? 'Illimité' : t.totalStock}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #222;">
            <img src="${t.ticketDesignUrl}" alt="design ${t.name}" width="80" style="border-radius:6px;"/>
          </td>
        </tr>`,
      )
      .join('');

    const row = (label: string, value: string) => `
      <tr>
        <td style="padding:8px 12px;color:#888;font-size:13px;width:160px;">${label}</td>
        <td style="padding:8px 12px;color:#eee;font-size:14px;">${value}</td>
      </tr>`;

    const msg = {
      to: params.to,
      from: {
        email: process.env.SENDGRID_FROM_EMAIL!,
        name: process.env.SENDGRID_FROM_NAME || 'Vybe Team',
      },
      subject: `Nouvel événement à valider : ${params.title}`,
      text:
        `Nouvel événement à valider : ${params.title}\n` +
        `Lieu : ${params.location}\nDébut : ${fmt(params.startDate)}\n` +
        `Valider : ${params.approveUrl}\nRefuser : ${params.rejectUrl}`,
      html: `
<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#0d0d0d;font-family:'Helvetica Neue',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0d0d0d;padding:40px 0;">
    <tr><td align="center">
      <table width="600" cellpadding="0" cellspacing="0" style="background:#141414;border-radius:16px;overflow:hidden;">
        <tr><td align="center" style="background:linear-gradient(135deg,#7B2FF7,#F107A3);padding:32px;">
          <h1 style="color:#fff;margin:0;font-size:22px;">Événement à modérer</h1>
        </td></tr>
        <tr><td style="padding:24px 32px;">
          ${params.posterUrl ? `<img src="${params.posterUrl}" alt="affiche" width="536" style="width:100%;border-radius:12px;margin-bottom:24px;"/>` : ''}
          <h2 style="color:#fff;margin:0 0 16px;">${params.title}</h2>
          <p style="color:#aaa;line-height:1.6;">${params.description}</p>
          <table width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0;background:#1a1a1a;border-radius:10px;">
            ${row('Début', fmt(params.startDate))}
            ${row('Fin', fmt(params.endDate))}
            ${row('Lieu', params.location)}
            ${row('GPS', gps)}
            ${row('Catégorie', params.category)}
            ${row('Dress code', params.dressCode || '—')}
            ${row('Limite achat', fmt(params.purchaseDeadline))}
            ${row('Billetterie', params.totalCapacity == null ? 'Illimitée' : `Limitée — ${params.totalCapacity} billets`)}
            ${row('Créateur', params.creatorLabel)}
          </table>
          <h3 style="color:#fff;margin:24px 0 8px;">Catégories de billets</h3>
          <table width="100%" cellpadding="0" cellspacing="0" style="background:#1a1a1a;border-radius:10px;">
            <tr>
              <th style="text-align:left;padding:8px 12px;color:#888;font-size:12px;">Nom</th>
              <th style="text-align:left;padding:8px 12px;color:#888;font-size:12px;">Prix</th>
              <th style="text-align:left;padding:8px 12px;color:#888;font-size:12px;">Stock</th>
              <th style="text-align:left;padding:8px 12px;color:#888;font-size:12px;">Design</th>
            </tr>
            ${ticketsRows}
          </table>
          <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:32px;"><tr>
            <td align="center" style="padding:8px;">
              <a href="${params.approveUrl}" style="display:inline-block;background:#1db954;color:#fff;text-decoration:none;padding:14px 28px;border-radius:10px;font-weight:700;">✅ Valider</a>
            </td>
            <td align="center" style="padding:8px;">
              <a href="${params.rejectUrl}" style="display:inline-block;background:#e0245e;color:#fff;text-decoration:none;padding:14px 28px;border-radius:10px;font-weight:700;">❌ Refuser</a>
            </td>
          </tr></table>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`,
    };

    try {
      await sgMail.send(msg);
      this.logger.log(`Mail de modération envoyé à ${params.to}`);
    } catch (error) {
      this.logger.error(
        `Erreur lors de l'envoi du mail de modération : ${error.message}`,
      );
      throw new InternalServerErrorException(
        "Impossible d'envoyer le mail de modération.",
      );
    }
  }

  async sendEventDecisionEmail(
    to: string,
    eventTitle: string,
    approved: boolean,
  ): Promise<void> {
    const subject = approved
      ? `Votre événement a été validé : ${eventTitle}`
      : `Votre événement a été refusé : ${eventTitle}`;
    const body = approved
      ? `Bonne nouvelle ! Votre événement « ${eventTitle} » a été validé par l'équipe Vybe et est désormais publié.`
      : `Votre événement « ${eventTitle} » n'a pas été retenu par l'équipe Vybe. Vous pouvez nous contacter pour plus d'informations.`;

    const msg = {
      to,
      from: {
        email: process.env.SENDGRID_FROM_EMAIL!,
        name: process.env.SENDGRID_FROM_NAME || 'Vybe Team',
      },
      subject,
      text: body,
      html: `
<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#0d0d0d;font-family:'Helvetica Neue',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0d0d0d;padding:40px 0;">
    <tr><td align="center">
      <table width="560" cellpadding="0" cellspacing="0" style="background:#141414;border-radius:16px;overflow:hidden;">
        <tr><td align="center" style="background:linear-gradient(135deg,#7B2FF7,#F107A3);padding:32px;">
          <h1 style="color:#fff;margin:0;font-size:22px;">${approved ? 'Événement validé' : 'Événement refusé'}</h1>
        </td></tr>
        <tr><td style="padding:32px 40px;">
          <p style="color:#ccc;font-size:15px;line-height:1.7;">${body}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`,
    };

    try {
      await sgMail.send(msg);
      this.logger.log(
        `Mail de décision (${approved ? 'validé' : 'refusé'}) envoyé à ${to}`,
      );
    } catch (error) {
      this.logger.error(
        `Erreur lors de l'envoi du mail de décision : ${error.message}`,
      );
      throw new InternalServerErrorException(
        "Impossible d'envoyer le mail de décision.",
      );
    }
  }

  // Relaie un message du formulaire « Contacter l'équipe Vybe ». Le mail EST le
  // canal (aucune persistance) ; `replyTo` = l'adresse de l'utilisateur pour que
  // l'équipe réponde directement. La désinfection HTML se fait ici, au plus près
  // de la construction du message, pour couvrir tous les appelants.
  async sendContactMessage(params: {
    fromEmail: string;
    reason: string;
    subject?: string;
    message: string;
  }): Promise<void> {
    // Message issu d'un formulaire PUBLIC (utilisateur non authentifié) : on
    // échappe le HTML avant de l'injecter, PUIS on convertit les retours à la
    // ligne — jamais l'inverse (sinon les <br> seraient ré-échappés).
    const escapeHtml = (s: string) =>
      s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    const subject = params.subject?.trim() || 'Sans objet';
    const safeReason = escapeHtml(params.reason);
    const safeSubject = escapeHtml(subject);
    const safeMessage = escapeHtml(params.message).replace(/\n/g, '<br>');
    const safeFrom = escapeHtml(params.fromEmail);

    // Destinataire = boîte de l'équipe Vybe (même fallback que la modération).
    const to =
      this.config.get<string>('VYBE_TEAM_EMAIL') ??
      process.env.SENDGRID_FROM_EMAIL!;

    const msg = {
      to,
      // `from` reste l'expéditeur vérifié Vybe (contrainte SendGrid) ; c'est
      // `replyTo` qui porte l'adresse de l'utilisateur.
      from: {
        email: process.env.SENDGRID_FROM_EMAIL!,
        name: process.env.SENDGRID_FROM_NAME || 'Vybe Team',
      },
      replyTo: params.fromEmail,
      subject: `[Contact – ${params.reason}] ${subject}`,
      text:
        `De : ${params.fromEmail}\n` +
        `Motif : ${params.reason}\n` +
        `Objet : ${subject}\n\n` +
        params.message,
      html: `
<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#0d0d0d;font-family:'Helvetica Neue',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0d0d0d;padding:40px 0;">
    <tr><td align="center">
      <table width="560" cellpadding="0" cellspacing="0" style="background:#141414;border-radius:16px;overflow:hidden;">
        <tr><td align="center" style="background:linear-gradient(135deg,#7B2FF7,#F107A3);padding:32px;">
          <h1 style="color:#fff;margin:0;font-size:22px;">Nouveau message de contact</h1>
        </td></tr>
        <tr><td style="padding:32px 40px;">
          <p style="color:#888;margin:0 0 4px;font-size:12px;text-transform:uppercase;letter-spacing:1px;">Motif</p>
          <p style="color:#fff;margin:0 0 20px;font-size:15px;">${safeReason}</p>
          <p style="color:#888;margin:0 0 4px;font-size:12px;text-transform:uppercase;letter-spacing:1px;">Objet</p>
          <p style="color:#fff;margin:0 0 20px;font-size:15px;">${safeSubject}</p>
          <p style="color:#888;margin:0 0 4px;font-size:12px;text-transform:uppercase;letter-spacing:1px;">Message</p>
          <p style="color:#ccc;margin:0 0 24px;font-size:15px;line-height:1.7;">${safeMessage}</p>
          <table width="100%" cellpadding="0" cellspacing="0" style="background:#1a1a1a;border-radius:10px;">
            <tr>
              <td style="padding:14px 16px;color:#888;font-size:13px;">Répondre à</td>
              <td style="padding:14px 16px;font-size:13px;"><a href="mailto:${safeFrom}" style="color:#F107A3;text-decoration:none;">${safeFrom}</a></td>
            </tr>
          </table>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`,
    };

    try {
      await sgMail.send(msg);
      this.logger.log(`Mail de contact relayé (reply-to ${params.fromEmail})`);
    } catch (error) {
      this.logger.error(
        `Erreur lors de l'envoi du mail de contact : ${error.message}`,
      );
      throw new InternalServerErrorException(
        "Impossible d'envoyer votre message, réessayez.",
      );
    }
  }

  // Alerte l'équipe Vybe qu'un organisateur réclame son net (retrait MANUEL :
  // c'est Vybe qui envoie l'argent). Le mail EST le canal (aucune persistance).
  // Le montant est celui recalculé serveur — jamais une valeur fournie par le
  // client. `replyTo` = l'email de l'organisateur quand il en a un.
  async sendPayoutClaimEmail(params: {
    user: {
      id: string;
      firstname: string | null;
      lastname: string | null;
      email: string | null;
      phone: string | null;
    };
    currency: 'USD' | 'CDF';
    amount: number;
    mmoNumber: string;
    confirmUrl: string;
    rejectUrl: string;
  }): Promise<void> {
    const escapeHtml = (s: string) =>
      s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    // CDF sans décimale, USD à 2 décimales ; format français (ex. « 12 000 CDF »).
    const amountRounded =
      params.currency === 'CDF'
        ? Math.round(params.amount)
        : Math.round(params.amount * 100) / 100;
    const amountLabel = `${amountRounded.toLocaleString('fr-FR', {
      minimumFractionDigits: params.currency === 'CDF' ? 0 : 2,
      maximumFractionDigits: params.currency === 'CDF' ? 0 : 2,
    })} ${params.currency}`;

    const fullName =
      [params.user.firstname, params.user.lastname]
        .filter(Boolean)
        .join(' ')
        .trim() || '(nom non renseigné)';
    const safeName = escapeHtml(fullName);
    const safeEmail = escapeHtml(params.user.email ?? '—');
    const safePhone = escapeHtml(params.user.phone ?? '—');
    const safeMmo = escapeHtml(params.mmoNumber);
    const safeAmount = escapeHtml(amountLabel);
    const safeConfirmUrl = escapeHtml(params.confirmUrl);
    const safeRejectUrl = escapeHtml(params.rejectUrl);

    // Destinataire = boîte de l'équipe Vybe (même fallback que la modération/contact).
    const to =
      this.config.get<string>('VYBE_TEAM_EMAIL') ??
      process.env.SENDGRID_FROM_EMAIL!;

    const msg = {
      to,
      from: {
        email: process.env.SENDGRID_FROM_EMAIL!,
        name: process.env.SENDGRID_FROM_NAME || 'Vybe Team',
      },
      // Répondre tombe sur l'organisateur quand il a un email.
      ...(params.user.email ? { replyTo: params.user.email } : {}),
      subject: `[Retrait net] ${fullName} réclame ${amountLabel}`,
      text:
        `Demande de retrait du net (envoi Mobile Money manuel par Vybe).\n\n` +
        `Organisateur : ${fullName}\n` +
        `User ID : ${params.user.id}\n` +
        `Email : ${params.user.email ?? '—'}\n` +
        `Téléphone : ${params.user.phone ?? '—'}\n\n` +
        `Montant à envoyer : ${amountLabel}\n` +
        `Numéro Mobile Money de réception : ${params.mmoNumber}\n` +
        `\nConfirmer (argent envoyé) : ${params.confirmUrl}\n` +
        `Rejeter (restaurer le solde) : ${params.rejectUrl}\n\n` +
        `Vérifier l'identité et le solde avant d'effectuer l'envoi.`,
      html: `
<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#0d0d0d;font-family:'Helvetica Neue',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0d0d0d;padding:40px 0;">
    <tr><td align="center">
      <table width="560" cellpadding="0" cellspacing="0" style="background:#141414;border-radius:16px;overflow:hidden;">
        <tr><td align="center" style="background:linear-gradient(135deg,#7B2FF7,#F107A3);padding:32px;">
          <h1 style="color:#fff;margin:0;font-size:22px;">Demande de retrait du net</h1>
        </td></tr>
        <tr><td style="padding:32px 40px;">
          <p style="color:#ccc;margin:0 0 24px;font-size:15px;line-height:1.7;">
            Cet organisateur réclame son solde net. <b style="color:#fff;">Envoi Mobile Money à effectuer manuellement par Vybe.</b>
          </p>
          <table width="100%" cellpadding="0" cellspacing="0" style="background:#1a1a1a;border-radius:10px;">
            <tr><td style="padding:14px 16px;color:#888;font-size:13px;">Organisateur</td><td style="padding:14px 16px;color:#fff;font-size:13px;">${safeName}</td></tr>
            <tr><td style="padding:14px 16px;color:#888;font-size:13px;">Email</td><td style="padding:14px 16px;color:#fff;font-size:13px;">${safeEmail}</td></tr>
            <tr><td style="padding:14px 16px;color:#888;font-size:13px;">Téléphone</td><td style="padding:14px 16px;color:#fff;font-size:13px;">${safePhone}</td></tr>
            <tr><td style="padding:14px 16px;color:#888;font-size:13px;">User ID</td><td style="padding:14px 16px;color:#666;font-size:12px;">${escapeHtml(params.user.id)}</td></tr>
          </table>
          <table width="100%" cellpadding="0" cellspacing="0" style="margin-top:16px;background:#1a1a1a;border-radius:10px;border:1px solid #F107A3;">
            <tr><td style="padding:16px;color:#888;font-size:12px;text-transform:uppercase;letter-spacing:1px;">Montant à envoyer</td><td style="padding:16px;color:#fff;font-size:18px;font-weight:bold;text-align:right;">${safeAmount}</td></tr>
            <tr><td style="padding:16px;color:#888;font-size:12px;text-transform:uppercase;letter-spacing:1px;">Numéro de réception</td><td style="padding:16px;color:#fff;font-size:16px;font-weight:bold;text-align:right;">${safeMmo}</td></tr>
          </table>
          <p style="color:#888;margin:24px 0 0;font-size:13px;line-height:1.6;">
            Vérifier l'identité de l'organisateur et la cohérence du solde avant tout envoi.
          </p>
          <table cellpadding="0" cellspacing="0" style="margin:24px auto 0;"><tr>
            <td style="padding:0 8px;">
              <a href="${safeConfirmUrl}" style="display:inline-block;padding:14px 26px;border-radius:10px;font-weight:700;background:#1db954;color:#fff;text-decoration:none;">Confirmer l'envoi</a>
            </td>
            <td style="padding:0 8px;">
              <a href="${safeRejectUrl}" style="display:inline-block;padding:14px 26px;border-radius:10px;font-weight:700;background:#e0245e;color:#fff;text-decoration:none;">Rejeter</a>
            </td>
          </tr></table>
          <p style="color:#9aa0a6;font-size:12px;margin:16px 0 0;">Confirmer = l'argent a été envoyé (le solde du client est déjà déduit). Rejeter = restaure le solde du client (ex. mauvais numéro).</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`,
    };

    try {
      await sgMail.send(msg);
      this.logger.log(
        `Mail de demande de retrait relayé (user ${params.user.id}, ${amountLabel})`,
      );
    } catch (error) {
      this.logger.error(
        `Erreur lors de l'envoi du mail de retrait : ${error.message}`,
      );
      throw new InternalServerErrorException(
        'Impossible de transmettre ta demande, réessaye.',
      );
    }
  }

  // Notification de fin de paiement à l'acheteur (comptes sans téléphone). Même
  // gabarit que les autres mails Vybe. Lève en cas d'échec : l'appelant
  // (PaymentNotifier) journalise sans jamais casser le paiement.
  async sendPaymentNotification(
    to: string,
    email: PaymentEmail,
  ): Promise<void> {
    const msg = {
      to,
      from: {
        email: process.env.SENDGRID_FROM_EMAIL!,
        name: process.env.SENDGRID_FROM_NAME || 'Vybe Team',
      },
      subject: email.subject,
      text: `${email.body}\n\n${email.buttonLabel} : ${email.buttonUrl}`,
      html: `
<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8"/></head>
<body style="margin:0;padding:0;background:#0d0d0d;font-family:'Helvetica Neue',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#0d0d0d;padding:40px 0;">
    <tr><td align="center">
      <table width="560" cellpadding="0" cellspacing="0" style="background:#141414;border-radius:16px;overflow:hidden;">
        <tr><td align="center" style="background:linear-gradient(135deg,#7B2FF7,#F107A3);padding:32px;">
          <h1 style="color:#fff;margin:0;font-size:22px;">${escapeHtmlText(email.heading)}</h1>
        </td></tr>
        <tr><td style="padding:32px 40px;">
          <p style="color:#ccc;font-size:15px;line-height:1.7;">${escapeHtmlText(email.body)}</p>
          <p style="text-align:center;margin:28px 0 0;">
            <a href="${escapeHtmlText(email.buttonUrl)}" style="display:inline-block;background:linear-gradient(135deg,#7B2FF7,#F107A3);color:#fff;text-decoration:none;font-weight:600;padding:12px 28px;border-radius:12px;">${escapeHtmlText(email.buttonLabel)}</a>
          </p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`,
    };
    await sgMail.send(msg);
    this.logger.log(`Mail de paiement « ${email.heading} » envoyé à ${to}`);
  }

  // Alerte équipe : paiement accepté mais non honoré automatiquement (REVIEW).
  // Texte brut factuel : sert au rapprochement sur le portail Araka.
  async sendPaymentReviewAlert(
    to: string,
    a: PaymentReviewAlert,
  ): Promise<void> {
    const lines = [
      `Paiement à vérifier (REVIEW) — remboursement ou attribution manuelle.`,
      ``,
      `Référence Vybe (paymentRef) : ${a.paymentRef}`,
      `Référence Araka (providerTxnId) : ${a.providerTxnId ?? '—'}`,
      `Montant : ${a.amount} ${a.currency}`,
      `Acheteur : ${a.buyerId} (${a.buyerIdentifier})`,
      `Événement : ${a.eventTitle}`,
      `Catégories : ${a.categories}`,
      `Raison : ${a.reason}`,
    ];
    const text = lines.join('\n');
    await sgMail.send({
      to,
      from: {
        email: process.env.SENDGRID_FROM_EMAIL!,
        name: process.env.SENDGRID_FROM_NAME || 'Vybe Team',
      },
      subject: `[Vybe] Paiement à vérifier : ${a.paymentRef}`,
      text,
      html: `<pre style="font-family:monospace;font-size:14px;">${escapeHtmlText(text)}</pre>`,
    });
    this.logger.warn(`Alerte REVIEW envoyée pour ${a.paymentRef}`);
  }
}
