import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CncCatalog, CncOrder } from '@boardsesh/shared-schema';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';

/**
 * The preview-first flow, end to end through the component: who may ask for a
 * preview, what happens to it when the wall changes underneath it, and what has
 * to be true before anybody can be charged.
 *
 * The GraphQL client is mocked at the transport, not the hooks, so the wiring
 * under test is the real one — `createCncPreview` really is the call the button
 * makes, and `finaliseCncOrder` really does carry the previewed order's id. The
 * layout and artwork-validation hooks stay stubbed: both debounce against
 * timers and neither has anything to say about this flow.
 */

vi.mock('react-i18next', () => ({
  useTranslation: (ns?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(ns, key, options),
    i18n: { language: 'en-US' },
  }),
  Trans: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));

vi.mock('@/app/components/i18n/locale-link', () => ({
  default: ({ href, children }: { href: string; children?: React.ReactNode }) => <a href={href}>{children}</a>,
}));

const useSession = vi.hoisted(() =>
  vi.fn<() => { data: { user: { id: string }; authSessionId: string }; status: string }>(),
);
vi.mock('next-auth/react', () => ({ useSession }));

const openAuthModal = vi.hoisted(() => vi.fn());
vi.mock('@/app/components/providers/auth-modal-provider', () => ({
  useAuthModal: () => ({ openAuthModal }),
}));

const useWsAuthToken = vi.hoisted(() => vi.fn());
vi.mock('@/app/hooks/use-ws-auth-token', () => ({ useWsAuthToken }));

vi.mock('@/app/lib/user-preferences-db', () => ({
  getPreference: vi.fn().mockResolvedValue(null),
  setPreference: vi.fn().mockResolvedValue(undefined),
  removePreference: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/app/lib/cnc-funnel-analytics', () => ({
  trackCncFunnelEvent: vi.fn(),
}));

const graphqlRequest = vi.hoisted(() => vi.fn());
vi.mock('@/app/lib/graphql/client', () => ({
  createGraphQLHttpClient: () => ({ request: graphqlRequest }),
  getGraphQLHttpUrl: () => 'https://api.boardsesh.test/graphql',
}));

const useCncLayout = vi.hoisted(() => vi.fn<typeof import('../configurator/use-cnc-layout').useCncLayout>());
vi.mock('../configurator/use-cnc-layout', () => ({ useCncLayout }));

vi.mock('../configurator/use-cnc-artwork-validation', () => ({
  useCncArtworkValidation: () => ({ ok: null, collisions: [], isChecking: false, errorKey: null }),
}));

const ConfiguratorModule = await import('../configurator/configurator');
const Configurator = ConfiguratorModule.default;

const ORDER_PATH = '/build-plans/orders/BS-CNC-K7QM3T';
const ORDER_URL = `https://www.boardsesh.com${ORDER_PATH}`;
const locationAssign = vi.fn();

function catalog(): CncCatalog {
  return {
    version: '1',
    entries: [
      {
        boardName: 'kilter',
        layoutId: 8,
        sizeId: 25,
        setIds: '26,27,28,29',
        label: '10x12',
        kickerOptional: false,
        manufacturingOptions: [
          {
            key: 'supportStrips',
            values: ['true', 'false'],
            defaultValue: 'true',
            valueType: 'boolean',
            kickerOnly: false,
          },
          {
            key: 'engraveHoldIds',
            values: ['false', 'true'],
            defaultValue: 'true',
            valueType: 'boolean',
            kickerOnly: false,
          },
        ],
        tiers: [
          { tier: 'personal', amountCents: 0, currency: 'AUD' },
          { tier: 'commercial_single', amountCents: 0, currency: 'AUD' },
        ],
      },
    ],
    artworkFonts: ['liberation-sans'],
    artworkRules: { maxItems: 4, minWidthMm: 40, maxWidthMm: 1200, maxTextChars: 40, allowedKinds: ['text', 'svg'] },
  };
}

function readyOrder(): CncOrder {
  return {
    id: '41',
    licenceId: 'BS-CNC-K7QM3T',
    tier: null,
    status: 'preview_ready',
    boardName: 'kilter',
    layoutId: 8,
    sizeId: 25,
    setIds: '26,27,28,29',
    options: {},
    artwork: null,
    licenseeName: null,
    customerSiteName: null,
    amountCents: null,
    currency: null,
    createdAt: '2026-09-07T00:00:00.000Z',
    paidAt: null,
    generatedAt: null,
    zipSizeBytes: null,
    downloadCount: 0,
    lastDownloadedAt: null,
    errorMessage: null,
    hasPreview: true,
    previewGeneratedAt: '2026-09-07T00:00:30.000Z',
    previewImages: [{ name: 'panel1.png', url: 'https://api.boardsesh.test/preview/panel1.png?token=abc' }],
    configHash: 'sha256-of-the-wall',
  };
}

/** Route by operation, the way the backend does — one mock, every call the flow makes. */
function respond(document: string) {
  if (document.includes('mutation CreateCncPreview')) {
    return Promise.resolve({ createCncPreview: readyOrder() });
  }
  if (document.includes('query GetCncOrder')) {
    return Promise.resolve({ cncOrder: readyOrder() });
  }
  if (document.includes('mutation FinaliseCncOrder')) {
    return Promise.resolve({
      finaliseCncOrder: { orderId: '41', licenceId: 'BS-CNC-K7QM3T', checkoutUrl: ORDER_URL },
    });
  }
  return Promise.resolve({});
}

function renderConfigurator(selectedCatalog: CncCatalog = catalog()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <Configurator catalog={selectedCatalog} locale="en-US" />
    </QueryClientProvider>,
  );
}

/**
 * The board config the layout hook was last asked about.
 *
 * The hook is stubbed, but it is still the component's own `configInput` that
 * reaches it - the same object checkout is built from - so this is where a
 * control's effect on the order shows up without a network round trip.
 */
function lastLayoutConfig(): { options: Record<string, unknown> } {
  const calls = useCncLayout.mock.calls;
  if (calls.length === 0) {
    throw new Error('the layout hook was never called');
  }
  return calls[calls.length - 1][0] as { options: Record<string, unknown> };
}

/** The variables one operation was sent with, or undefined if it never was. */
function sentCall(operation: string): unknown {
  const call = graphqlRequest.mock.calls.find((args) => String(args[0]).includes(operation));
  return call?.[1];
}

/** The rail's one button, whatever it currently says. */
function primaryAction(): HTMLButtonElement {
  const button =
    screen.queryByRole('button', {
      name: /free preview|Update preview|Generate free build pack|Drawing your preview/i,
    }) ?? null;
  if (!button) {
    throw new Error('the rail has no primary action');
  }
  return button as HTMLButtonElement;
}

async function previewThisWall() {
  fireEvent.click(primaryAction());
  await screen.findByRole('button', { name: 'Generate free build pack' });
}

beforeEach(() => {
  useSession
    .mockReset()
    .mockReturnValue({ data: { user: { id: 'buyer-a' }, authSessionId: 'login-a' }, status: 'authenticated' });
  openAuthModal.mockReset();
  graphqlRequest.mockReset().mockImplementation((document: string) => respond(document));
  locationAssign.mockReset();
  useWsAuthToken.mockReset().mockReturnValue({ token: 'ws-token', isAuthenticated: true });
  useCncLayout.mockReset().mockReturnValue({ summary: null, model: null, isLoading: false, errorKey: null });
  Object.defineProperty(window, 'location', {
    configurable: true,
    writable: true,
    value: { assign: locationAssign, origin: 'http://localhost', href: 'http://localhost/build-plans' },
  });
});

describe('the preview step', () => {
  it('shows translated failure feedback when a signed-in credential request fails', async () => {
    const { useCncLayout: realLayout } = await vi.importActual<typeof import('../configurator/use-cnc-layout')>(
      '../configurator/use-cnc-layout',
    );
    useCncLayout.mockImplementation(realLayout);
    useWsAuthToken.mockReturnValue({
      token: null,
      isAuthenticated: false,
      isLoading: false,
      error: 'Credential endpoint unavailable',
    });
    renderConfigurator();

    expect(await screen.findByText(tFromCatalog('cnc', 'errors.generic'))).toBeTruthy();
    expect(graphqlRequest).not.toHaveBeenCalled();
    expect(screen.queryByText('Credential endpoint unavailable')).toBeNull();
  });

  it('asks a signed-out buyer to sign in rather than calling the generator', async () => {
    useWsAuthToken.mockReturnValue({ token: null, isAuthenticated: false });
    renderConfigurator();

    fireEvent.click(await screen.findByRole('button', { name: 'Sign in for a free preview' }));

    await waitFor(() => expect(openAuthModal).toHaveBeenCalled());
    expect(openAuthModal.mock.calls[0][0]).toMatchObject({ callbackUrl: '/build-plans' });
    expect(graphqlRequest).not.toHaveBeenCalled();
  });

  it('previews the wall on screen and shows the watermarked sheets', async () => {
    renderConfigurator();

    fireEvent.click(await screen.findByRole('button', { name: 'Get a free preview' }));

    await waitFor(() => {
      const previewCall = sentCall('mutation CreateCncPreview');
      expect(previewCall).toMatchObject({ config: { boardName: 'kilter', sizeId: 25 } });
    });

    // Nothing dims, crops or lightboxes the sheets: the watermark is the point
    // of this screen, so the tile is a plain image with its own caption.
    expect(await screen.findByRole('img', { name: 'Panel 1' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'Download the preview' })).toBeDefined();
  });

  it('turns the same button into "Update preview" once the wall changes underneath it', async () => {
    renderConfigurator();
    await previewThisWall();

    // MUI's Switch is `role="switch"`; the licence tick below is the page's
    // only `checkbox`.
    fireEvent.click(screen.getByRole('switch', { name: 'Engrave hold numbers' }));

    // Same button, same place, changed label — never a second preview button.
    await screen.findByRole('button', { name: 'Update preview' });
    expect(screen.queryByRole('button', { name: 'Generate free build pack' })).toBeNull();
  });
});

describe('the manufacturing step', () => {
  it('draws a boolean option as a switch rather than a two-item dropdown', async () => {
    renderConfigurator();

    const toggle = (await screen.findByRole('switch', { name: 'Seam backing strips' })) as HTMLInputElement;

    expect(toggle.checked).toBe(true);
    expect(screen.getByText(/150 mm plywood strips/)).toBeDefined();
    // The same option must not also be offered as a select.
    expect(screen.queryByLabelText('Seam backing strips')).toBe(toggle);
  });

  it('carries the flip into the config the layout and checkout are built from', async () => {
    renderConfigurator();

    const toggle = (await screen.findByRole('switch', { name: 'Seam backing strips' })) as HTMLInputElement;
    expect(lastLayoutConfig().options.supportStrips).toBe(true);

    fireEvent.click(toggle);

    await waitFor(() => expect(lastLayoutConfig().options.supportStrips).toBe(false));
    expect((screen.getByRole('switch', { name: 'Seam backing strips' }) as HTMLInputElement).checked).toBe(false);
  });
});

describe('the finalise step', () => {
  it('is not offered at all until a preview is ready', async () => {
    renderConfigurator();

    await screen.findByRole('button', { name: 'Get a free preview' });
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Generate free build pack' })).toBeNull();
  });

  it('stays disabled until the licence questions are answered', async () => {
    renderConfigurator();
    await previewThisWall();

    expect(primaryAction().disabled).toBe(true);
    // A disabled button always says why.
    expect(screen.getByText('Fill this in before you generate your pack.')).toBeDefined();
  });

  it('offers only non-commercial generation and directs commercial enquiries to partnerships', async () => {
    renderConfigurator();
    await previewThisWall();

    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryByLabelText(/Customer or gym name/)).toBeNull();
    expect(screen.getByRole('link', { name: tFromCatalog('cnc', 'tiers.contact.cta') }).getAttribute('href')).toBe(
      'mailto:partnerships@boardsesh.com',
    );
    expect(screen.getByText(tFromCatalog('cnc', 'tiers.intro'))).toBeTruthy();
  });

  it('queues the free previewed pack by id and opens its order page', async () => {
    renderConfigurator();
    await previewThisWall();

    fireEvent.change(screen.getByLabelText(/Name on the licence/), { target: { value: 'Sam Bouldering' } });
    fireEvent.change(screen.getByLabelText(/Email/), { target: { value: 'sam@example.com' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'I accept the manufacturing licence' }));

    await waitFor(() => expect(primaryAction().disabled).toBe(false));
    fireEvent.click(primaryAction());

    await waitFor(() => {
      const finaliseCall = sentCall('mutation FinaliseCncOrder');
      // The order id is the whole contract: the wall itself is already on the
      // order the preview created.
      expect(finaliseCall).toEqual({
        input: {
          orderId: '41',
          tier: 'personal',
          licenseeName: 'Sam Bouldering',
          licenseeEmail: 'sam@example.com',
          customerSiteName: null,
          acceptLicence: true,
        },
      });
    });
    await waitFor(() => expect(locationAssign).toHaveBeenCalledWith(ORDER_PATH));
  });
});

describe('checkout session lifetime', () => {
  it.each(['token refresh', 'account switch', 'new login'] as const)(
    'handles a pending checkout during %s',
    async (transition) => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const selectedCatalog = catalog();
      const view = () => (
        <QueryClientProvider client={queryClient}>
          <Configurator catalog={selectedCatalog} locale="en-US" />
        </QueryClientProvider>
      );
      const mounted = render(view());
      await previewThisWall();
      fireEvent.change(screen.getByLabelText(/Name on the licence/), { target: { value: 'Sam Bouldering' } });
      fireEvent.change(screen.getByLabelText(/Email/), { target: { value: 'sam@example.com' } });
      fireEvent.click(screen.getByRole('checkbox', { name: 'I accept the manufacturing licence' }));

      type CheckoutReply = { finaliseCncOrder: { orderId: string; licenceId: string; checkoutUrl: string } };
      let finish: ((response: CheckoutReply) => void) | undefined;
      const pending = new Promise<CheckoutReply>((resolve) => {
        finish = resolve;
      });
      graphqlRequest.mockImplementation((document: string) =>
        document.includes('mutation FinaliseCncOrder') ? pending : respond(document),
      );
      await waitFor(() => expect(primaryAction().disabled).toBe(false));
      fireEvent.click(primaryAction());
      await screen.findByRole('button', { name: 'Queuing your build pack…' });

      useWsAuthToken.mockReturnValue({ token: 'rotated-token', isAuthenticated: true });
      if (transition !== 'token refresh') {
        useSession.mockReturnValue({
          data: { user: { id: transition === 'account switch' ? 'buyer-b' : 'buyer-a' }, authSessionId: 'new-login' },
          status: 'authenticated',
        });
      }
      mounted.rerender(view());
      if (transition === 'token refresh') {
        expect((screen.getByRole('button', { name: 'Queuing your build pack…' }) as HTMLButtonElement).disabled).toBe(
          true,
        );
      } else {
        expect(screen.queryByRole('img', { name: 'Panel 1' })).toBeNull();
      }

      await act(async () => {
        finish?.({ finaliseCncOrder: { orderId: '41', licenceId: 'BS-CNC-K7QM3T', checkoutUrl: ORDER_URL } });
        await pending;
      });
      if (transition === 'token refresh') {
        await waitFor(() => expect(locationAssign).toHaveBeenCalledWith(ORDER_PATH));
      } else {
        expect(locationAssign).not.toHaveBeenCalled();
      }
    },
  );
});

it('switches layouts, filters sizes, clears the preview and sends the OG kicker option', async () => {
  const mixedCatalog = catalog();
  const homewall = mixedCatalog.entries[0];
  mixedCatalog.entries.push(
    ...[14, 28].map((sizeId) => ({
      ...homewall,
      layoutId: 1,
      sizeId,
      label: sizeId === 14 ? '7x10' : '16x12',
      setIds: '1,20',
      kickerOptional: sizeId === 28,
      manufacturingOptions: [
        ...homewall.manufacturingOptions,
        {
          key: 'includeKicker',
          values: ['true', 'false'],
          defaultValue: String(sizeId === 28),
          valueType: 'boolean',
          kickerOnly: false,
        },
      ],
    })),
  );
  renderConfigurator(mixedCatalog);
  await previewThisWall();

  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Board' }));
  fireEvent.click(screen.getByRole('option', { name: 'Kilter Original (OG)' }));
  await waitFor(() => expect(screen.queryByRole('img', { name: 'Panel 1' })).toBeNull());
  expect(screen.getByRole('button', { name: 'Get a free preview' })).toBeDefined();
  expect(lastLayoutConfig()).toMatchObject({
    layoutId: 1,
    sizeId: 14,
    setIds: '1,20',
    options: { includeKicker: false },
  });

  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Wall size' }));
  expect(screen.queryByRole('option', { name: '10x12' })).toBeNull();
  fireEvent.click(screen.getByRole('option', { name: '16x12' }));
  expect(lastLayoutConfig()).toMatchObject({
    layoutId: 1,
    sizeId: 28,
    setIds: '1,20',
    options: { includeKicker: true },
  });
  fireEvent.click(screen.getByRole('switch', { name: 'Include the kicker' }));
  expect(lastLayoutConfig()).toMatchObject({ setIds: '1,20', options: { includeKicker: false } });
});

it('shows the layout number when the catalog introduces an unknown layout', async () => {
  const futureCatalog = catalog();
  futureCatalog.entries.push({ ...futureCatalog.entries[0], layoutId: 99 });
  renderConfigurator(futureCatalog);
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Board' }));
  expect(screen.getByRole('option', { name: 'Kilter · layout 99' })).toBeDefined();
  fireEvent.click(screen.getByRole('option', { name: 'Kilter · layout 99' }));
  expect(lastLayoutConfig()).toMatchObject({ layoutId: 99 });
});

// A long flow (two layouts × five sizes, engraving, submit) that runs close to
// the default 5 s under a loaded CI shard; give it room instead of a flaky red.
it('selects TB2 dimensions and engraving and submits the matching tuple', async () => {
  const supported = catalog();
  for (const layoutId of [10, 11]) {
    for (const sizeId of [9, 8, 7, 6, 10]) {
      supported.entries.push({
        ...supported.entries[0]!,
        boardName: 'tension',
        layoutId,
        sizeId,
        label: `TB2 size ${sizeId}`,
        setIds: '12,13',
        manufacturingOptions: [
          {
            key: 'tb2DimensionStandard',
            values: ['metric', 'imperial'],
            defaultValue: 'metric',
            valueType: 'string',
            kickerOnly: false,
          },
          {
            key: 'tb2Engraving',
            values: ['none', 'mirror', 'spray', 'both'],
            defaultValue: layoutId === 11 ? 'spray' : 'both',
            valueType: 'string',
            kickerOnly: false,
          },
        ],
      });
    }
  }
  renderConfigurator(supported);
  await previewThisWall();
  fireEvent.mouseDown(await screen.findByRole('combobox', { name: 'Board' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Tension Board 2' }));
  // Switching board families retires the old wall's preview; option changes
  // within one wall retain their stale preview until the buyer updates it.
  expect(screen.queryByRole('img', { name: 'Panel 1' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Get a free preview' })).toBeDefined();
  expect(screen.queryByRole('button', { name: 'Generate free build pack' })).toBeNull();
  expect(lastLayoutConfig()).toMatchObject({
    boardName: 'tension',
    sizeId: 9,
    layoutId: 10,
    options: { tb2DimensionStandard: 'metric', tb2Engraving: 'both' },
  });
  expect(screen.queryByRole('switch', { name: 'Engrave hold numbers' })).toBeNull();

  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Wall size' }));
  expect(await screen.findAllByRole('option')).toHaveLength(5);
  fireEvent.click(screen.getByRole('option', { name: 'TB2 size 10' }));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'TB2 dimensions' }));
  fireEvent.click(await screen.findByRole('option', { name: /Imperial/ }));
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'TB2 engraving' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Spray' }));
  expect(lastLayoutConfig()).toMatchObject({
    boardName: 'tension',
    layoutId: 11,
    sizeId: 10,
    options: { tb2DimensionStandard: 'imperial', tb2Engraving: 'spray' },
  });
  fireEvent.click(primaryAction());
  await waitFor(() =>
    expect(
      graphqlRequest.mock.calls.filter((args) => String(args[0]).includes('mutation CreateCncPreview')).at(-1)?.[1],
    ).toMatchObject({
      config: {
        boardName: 'tension',
        layoutId: 11,
        sizeId: 10,
        options: { tb2DimensionStandard: 'imperial', tb2Engraving: 'spray' },
      },
    }),
  );
}, 15_000);
