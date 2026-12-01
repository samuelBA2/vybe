import {
  BadRequestException,
  Controller,
  Get,
  Logger,
  Headers,
  HttpCode,
  Post,
  Req,
} from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { PaymentsService } from './payments.service';
import { PaymentsConfigService } from './payments-config.service';
import type { WebhookRequestContext } from './payment-provider.interface';

// Endpoint PUBLIC (aucun JwtAuthGuard) : c'est le fournisseur (PawaPay/Araka) qui
// appelle. La signature du corps est vérifiée dans le service ; si elle n'est pas
// vérifiable, le callback n'est PAS rejeté mais la confirmation est déléguée à
// checkStatus (source de vérité, appel authentifié) — un faux callback ne peut donc
// pas valider un paiement. On lit le corps BRUT (rawBody) : la signature (RFC-9421
// PawaPay, HMAC Araka) porte sur les octets exacts reçus, pas sur le JSON re-sérialisé.
@Controller('payments')
export class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly paymentsConfig: PaymentsConfigService,
  ) {}

  private readonly logger = new Logger(PaymentsController.name);
  // Config publique du checkout : taux + opérateurs Mobile Money disponibles.
  @Get('config')
  async config() {
    return this.paymentsConfig.getConfig();
  }

  @Post('webhook')
  @HttpCode(200)
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers() headers: Record<string, string>,
  ) {
    const raw = req.rawBody;
    this.logger.log(
      `Webhook received: ${raw}`,
  );

    if (!raw) {
      throw new BadRequestException('Corps de webhook absent.');
    }

    // Contexte requête pour les composants dérivés RFC-9421 signés par PawaPay en
    // prod (@method/@path/@authority). `trust proxy` étant actif, on privilégie
    // l'hôte transmis par le reverse-proxy (Render), qui correspond à l'autorité de
    // l'URL de callback publique appelée par PawaPay.
    const qIndex = req.originalUrl.indexOf('?');
    const context: WebhookRequestContext = {
      method: req.method,
      path: req.path,
      authority:
        (req.headers['x-forwarded-host'] as string) ?? req.headers.host ?? '',
      query: qIndex >= 0 ? req.originalUrl.slice(qIndex + 1) : undefined,
    };

    return this.payments.handleWebhook(raw.toString('utf8'), headers, context);
  }
}
