import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { NativeReleasePolicy } from '@boardsesh/shared-schema/native-release-policy';
import {
  listNativeReleasePolicies,
  setNativeReleasePolicy,
  SetNativeReleasePolicyInputSchema,
} from '../../services/native-release-policies';
import { applyRateLimit, validateInput } from './shared/helpers';
import { requireAdmin } from './social/roles';

export const nativeReleasePolicyQueries = {
  adminNativeReleasePolicies: async (
    _parent: unknown,
    _args: unknown,
    context: ConnectionContext,
  ): Promise<NativeReleasePolicy[]> => {
    await requireAdmin(context);
    await applyRateLimit(context, 60, 'adminNativeReleasePolicies');
    return listNativeReleasePolicies();
  },
};

export const nativeReleasePolicyMutations = {
  adminSetNativeReleasePolicy: async (
    _parent: unknown,
    args: { input: unknown },
    context: ConnectionContext,
  ): Promise<NativeReleasePolicy> => {
    await requireAdmin(context);
    await applyRateLimit(context, 30, 'adminSetNativeReleasePolicy');
    const settings = validateInput(SetNativeReleasePolicyInputSchema, args.input, 'input');
    return setNativeReleasePolicy(context.userId!, settings);
  },
};
