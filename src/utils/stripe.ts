import Stripe from "stripe";
import { STRIPE_SECRET_KEY } from "../config/env.js";
import { AppError } from "./app-error.js";

export interface StripeCheckoutSessionResult {
  id: string;
  url: string;
  paymentIntentId: string | null;
  status: string | null;
}

export interface StripeCreateCheckoutParams {
  amountInMinorUnits: number;
  currency: string;
  productName: string;
  productDescription: string;
  customerEmail?: string;
  successUrl: string;
  cancelUrl: string;
  metadata: Record<string, string>;
  idempotencyKey: string;
}

export interface StripeRefundResult {
  id: string;
  status: string | null;
}

export interface StripeWebhookSessionPayload {
  id: string;
  payment_status?: string | null;
  status?: string | null;
  payment_intent?: string | { id: string } | null;
  metadata?: Record<string, string> | null;
}

export interface StripeWebhookEventPayload {
  id: string;
  type: string;
  data: {
    object: Record<string, unknown>;
  };
}

export interface StripeRetrievedCheckoutSession {
  id: string;
  status: string | null;
  paymentStatus: string | null;
  paymentIntentId: string | null;
  metadata: Record<string, string>;
}

export interface StripeGateway {
  createCheckoutSession(
    params: StripeCreateCheckoutParams,
  ): Promise<StripeCheckoutSessionResult>;
  expireCheckoutSession(sessionId: string): Promise<{ status: string | null }>;
  retrieveCheckoutSession(
    sessionId: string,
  ): Promise<StripeRetrievedCheckoutSession>;
  createRefund(params: {
    paymentIntentId: string;
    reason?: string;
    idempotencyKey: string;
  }): Promise<StripeRefundResult>;
  constructWebhookEvent(
    rawBody: Buffer,
    signature: string,
    webhookSecret: string,
  ): StripeWebhookEventPayload;
}

let cachedStripe: Stripe | null = null;

function getStripeSdk(): Stripe {
  if (!STRIPE_SECRET_KEY) {
    throw new AppError(
      "Stripe secret key is not configured on the server",
      500,
      "STRIPE_NOT_CONFIGURED",
    );
  }

  if (!cachedStripe) {
    cachedStripe = new Stripe(STRIPE_SECRET_KEY);
  }

  return cachedStripe;
}

export const stripeGateway: StripeGateway = {
  async createCheckoutSession(
    params: StripeCreateCheckoutParams,
  ): Promise<StripeCheckoutSessionResult> {
    const stripe = getStripeSdk();

    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        ...(params.customerEmail ? { customer_email: params.customerEmail } : {}),
        line_items: [
          {
            price_data: {
              currency: params.currency,
              unit_amount: params.amountInMinorUnits,
              product_data: {
                name: params.productName,
                description: params.productDescription,
              },
            },
            quantity: 1,
          },
        ],
        success_url: params.successUrl,
        cancel_url: params.cancelUrl,
        metadata: params.metadata,
        payment_intent_data: {
          metadata: params.metadata,
        },
      },
      { idempotencyKey: params.idempotencyKey },
    );

    if (!session.url) {
      throw new AppError(
        "Stripe Checkout Session did not return a URL",
        502,
        "STRIPE_SESSION_ERROR",
      );
    }

    const paymentIntentId =
      typeof session.payment_intent === "string"
        ? session.payment_intent
        : session.payment_intent?.id ?? null;

    return {
      id: session.id,
      url: session.url,
      paymentIntentId,
      status: session.status ?? null,
    };
  },

  async expireCheckoutSession(
    sessionId: string,
  ): Promise<{ status: string | null }> {
    const stripe = getStripeSdk();
    const session = await stripe.checkout.sessions.expire(sessionId);
    return { status: session.status ?? null };
  },

  async retrieveCheckoutSession(
    sessionId: string,
  ): Promise<StripeRetrievedCheckoutSession> {
    const stripe = getStripeSdk();
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const paymentIntentId =
      typeof session.payment_intent === "string"
        ? session.payment_intent
        : session.payment_intent?.id ?? null;

    return {
      id: session.id,
      status: session.status ?? null,
      paymentStatus: session.payment_status ?? null,
      paymentIntentId,
      metadata: session.metadata ?? {},
    };
  },

  async createRefund(params: {
    paymentIntentId: string;
    reason?: string;
    idempotencyKey: string;
  }): Promise<StripeRefundResult> {
    const stripe = getStripeSdk();
    const refund = await stripe.refunds.create(
      {
        payment_intent: params.paymentIntentId,
        reason: "requested_by_customer",
        ...(params.reason ? { metadata: { refundReason: params.reason } } : {}),
      },
      { idempotencyKey: params.idempotencyKey },
    );

    return {
      id: refund.id,
      status: refund.status ?? null,
    };
  },

  constructWebhookEvent(
    rawBody: Buffer,
    signature: string,
    webhookSecret: string,
  ): StripeWebhookEventPayload {
    const stripe = getStripeSdk();
    const event = stripe.webhooks.constructEvent(
      rawBody,
      signature,
      webhookSecret,
    );
    return {
      id: event.id,
      type: event.type,
      data: {
        object: event.data.object as unknown as Record<string, unknown>,
      },
    };
  },
};
