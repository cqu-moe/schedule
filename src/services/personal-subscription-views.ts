import { and, asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import {
  personalSubscriptionViews,
  subscriptions,
  type PersonalSubscriptionView,
  type Subscription,
} from "../db/schema";
import { PERSONAL_VIEW_TYPES, type PersonalViewType } from "../../shared/subscription";

const PERSONAL_VIEW_SOURCE_NAMES = {
  personal_all: "我的全部课表",
  personal_courses: "我的课程",
  personal_exams: "我的考试",
} as const satisfies Record<PersonalViewType, string>;

/** 固定的三个个人视图，顺序由共享的 PERSONAL_VIEW_TYPES 决定。 */
export const PERSONAL_VIEWS: readonly { sourceType: PersonalViewType; sourceName: string }[] = PERSONAL_VIEW_TYPES.map(
  (sourceType) => ({ sourceType, sourceName: PERSONAL_VIEW_SOURCE_NAMES[sourceType] }),
);

export type ResolvedOwnedSubscription = {
  subscription: Subscription;
  view: PersonalSubscriptionView | null;
};

export async function resolveOwnedSubscription(
  database: D1Database,
  userId: string,
  sid: string,
): Promise<ResolvedOwnedSubscription | null> {
  const db = drizzle(database);
  const [resolvedView] = await db
    .select({ subscription: subscriptions, view: personalSubscriptionViews })
    .from(personalSubscriptionViews)
    .innerJoin(
      subscriptions,
      eq(personalSubscriptionViews.subscriptionId, subscriptions.id),
    )
    .where(and(
      eq(personalSubscriptionViews.id, sid),
      eq(subscriptions.userId, userId),
    ))
    .limit(1);
  if (resolvedView) return resolvedView;

  const [subscription] = await db
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.id, sid), eq(subscriptions.userId, userId)))
    .limit(1);
  return subscription ? { subscription, view: null } : null;
}

/** A canonical personal id addresses its all view in detail and link-management routes. */
export async function resolveOwnedSubscriptionView(
  database: D1Database,
  userId: string,
  sid: string,
): Promise<ResolvedOwnedSubscription | null> {
  const owner = await resolveOwnedSubscription(database, userId, sid);
  if (!owner || owner.view || owner.subscription.sourceType !== "personal") return owner;

  const view = await drizzle(database).select().from(personalSubscriptionViews)
    .where(and(
      eq(personalSubscriptionViews.subscriptionId, owner.subscription.id),
      eq(personalSubscriptionViews.sourceType, "personal_all"),
    )).get();
  return view ? { subscription: owner.subscription, view } : null;
}

export async function listPersonalViews(
  database: D1Database,
  subscriptionId: string,
): Promise<PersonalSubscriptionView[]> {
  return drizzle(database)
    .select()
    .from(personalSubscriptionViews)
    .where(eq(personalSubscriptionViews.subscriptionId, subscriptionId))
    .orderBy(asc(personalSubscriptionViews.createdAt), asc(personalSubscriptionViews.sourceType));
}
