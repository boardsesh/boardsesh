import { CredentialAuthorityUnavailable } from '@/app/lib/auth/credential-admission.server';
import { unavailableCredentialResponse } from '@/app/lib/auth/credential-admission-response.server';
import { getAdmittedServerSession } from '@/app/lib/auth/admitted-session.server';
import { requireExpectedViewer } from '@/app/lib/auth/expected-viewer.server';
import { type NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/app/lib/db/db';
import { esp32Controllers } from '@boardsesh/db/schema/app';
import { eq, and } from 'drizzle-orm';
import { z } from 'zod';
import { randomBytes } from 'crypto';

const registerControllerSchema = z.discriminatedUnion('boardName', [
  z.object({
    name: z.string().max(100).optional(),
    boardName: z.enum(['kilter', 'tension']),
    layoutId: z.number().int().positive(),
    sizeId: z.number().int().positive(),
    setIds: z.string().min(1),
  }),
  z.object({
    name: z.string().max(100).optional(),
    boardName: z.literal('spray'),
  }),
]);

// A Spraywall key is for wall devices (docs/boards/wall-devices.md), which pick their board
// when they subscribe, so there is no configuration to store. The columns are NOT
// NULL, and 0 is never a real layout or size.
const SPRAY_CONTROLLER_CONFIG = { layoutId: 0, sizeId: 0, setIds: '' };

const deleteControllerSchema = z.object({
  controllerId: z.string().uuid(),
});

export type ControllerInfo = {
  id: string;
  name: string | null;
  boardName: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  isOnline: boolean;
  lastSeen: string | null;
  createdAt: string;
};

// Every handler checks the expected viewer first. Its one caller is the
// /settings controllers card through the www guard, which always names the
// viewer, so a request without the header from a signed-in cookie is refused.
const VIEWER_POLICY = { route: '/api/internal/controllers', missing: 'reject' } as const;

// Consider controller online if seen within last 60 seconds
const ONLINE_THRESHOLD_MS = 60 * 1000;

/**
 * Generate a secure random API key
 */
function generateApiKey(): string {
  return randomBytes(32).toString('hex');
}

/**
 * GET - Get all ESP32 controllers registered by the logged-in user
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getAdmittedServerSession({ method: request.method });
    const viewerChanged = requireExpectedViewer(request, session, VIEWER_POLICY);
    if (viewerChanged) {
      return viewerChanged;
    }

    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const db = getDb();

    const controllers = await db.select().from(esp32Controllers).where(eq(esp32Controllers.userId, session.user.id));

    const now = Date.now();

    const controllerList: ControllerInfo[] = controllers.map((controller) => ({
      id: controller.id,
      name: controller.name,
      boardName: controller.boardName,
      layoutId: controller.layoutId,
      sizeId: controller.sizeId,
      setIds: controller.setIds,
      isOnline: controller.lastSeenAt ? now - controller.lastSeenAt.getTime() < ONLINE_THRESHOLD_MS : false,
      lastSeen: controller.lastSeenAt?.toISOString() ?? null,
      createdAt: controller.createdAt.toISOString(),
    }));

    return NextResponse.json({ controllers: controllerList });
  } catch (error) {
    if (error instanceof CredentialAuthorityUnavailable) {
      return unavailableCredentialResponse();
    }
    console.error('Failed to get controllers:', error);
    return NextResponse.json({ error: 'Failed to get controllers' }, { status: 500 });
  }
}

/**
 * POST - Register a new ESP32 controller
 * Returns the API key ONCE - it cannot be retrieved again
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getAdmittedServerSession({ method: request.method });
    const viewerChanged = requireExpectedViewer(request, session, VIEWER_POLICY);
    if (viewerChanged) {
      return viewerChanged;
    }

    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();

    const validationResult = registerControllerSchema.safeParse(body);
    if (!validationResult.success) {
      return NextResponse.json({ error: validationResult.error.issues[0].message }, { status: 400 });
    }

    const registration = validationResult.data;
    const { name, boardName } = registration;
    const { layoutId, sizeId, setIds } = registration.boardName === 'spray' ? SPRAY_CONTROLLER_CONFIG : registration;
    const apiKey = generateApiKey();

    const db = getDb();

    const [controller] = await db
      .insert(esp32Controllers)
      .values({
        userId: session.user.id,
        apiKey,
        name: name ?? null,
        boardName,
        layoutId,
        sizeId,
        setIds,
      })
      .returning();

    return NextResponse.json({
      success: true,
      controllerId: controller.id,
      apiKey, // Only returned on creation - save it now!
      controller: {
        id: controller.id,
        name: controller.name,
        boardName: controller.boardName,
        layoutId: controller.layoutId,
        sizeId: controller.sizeId,
        setIds: controller.setIds,
        isOnline: false,
        lastSeen: null,
        createdAt: controller.createdAt.toISOString(),
      },
    });
  } catch (error) {
    if (error instanceof CredentialAuthorityUnavailable) {
      return unavailableCredentialResponse();
    }
    console.error('Failed to register controller:', error);
    return NextResponse.json({ error: 'Failed to register controller' }, { status: 500 });
  }
}

/**
 * DELETE - Remove an ESP32 controller
 */
export async function DELETE(request: NextRequest) {
  try {
    const session = await getAdmittedServerSession({ method: request.method });
    const viewerChanged = requireExpectedViewer(request, session, VIEWER_POLICY);
    if (viewerChanged) {
      return viewerChanged;
    }

    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();

    const validationResult = deleteControllerSchema.safeParse(body);
    if (!validationResult.success) {
      return NextResponse.json({ error: validationResult.error.issues[0].message }, { status: 400 });
    }

    const { controllerId } = validationResult.data;
    const db = getDb();

    // Only delete if user owns the controller
    await db
      .delete(esp32Controllers)
      .where(and(eq(esp32Controllers.id, controllerId), eq(esp32Controllers.userId, session.user.id)));

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof CredentialAuthorityUnavailable) {
      return unavailableCredentialResponse();
    }
    console.error('Failed to delete controller:', error);
    return NextResponse.json({ error: 'Failed to delete controller' }, { status: 500 });
  }
}
