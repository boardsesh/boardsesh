import { createInitialState } from 'expo-router/build/react-navigation/core/createInitialState';
import { StackRouter, type StackNavigationState } from 'expo-router/build/react-navigation/routers/StackRouter';
import { ROOT_CHAIN } from 'expo-router/build/react-navigation/routers/stateKeys';
import type { ParamListBase } from 'expo-router/build/react-navigation/routers/types';
import { isActionHandled } from 'expo-router/build/react-navigation/routers/utils';

/** A first visit can mount the legacy redirector as the only route in the Climbs tab. */
export function legacyClimbStack(initialRouteName: 'index' | '[climbUuid]') {
  const stack = StackRouter({});
  const config = { routeNames: ['index', '[climbUuid]'], routeGetIdList: {} };
  let state = createInitialState<StackNavigationState<ParamListBase>>({
    ...config,
    initialRouteName,
    parentChain: ROOT_CHAIN,
  });
  function dispatch(action: Parameters<typeof stack.getStateForAction>[1]) {
    const result = stack.getStateForAction(state, action, config);
    // Back at index zero bubbles to the tab navigator, leaving this stack intact.
    if (isActionHandled(result)) {
      state = result.state;
    }
  }
  return {
    getState: () => state,
    visit: () => {
      dispatch({ type: 'NAVIGATE', payload: { name: '[climbUuid]' } });
      return state.routes[state.index].key;
    },
    back: () => dispatch({ type: 'GO_BACK' }),
    replace: () => dispatch({ type: 'REPLACE', payload: { name: 'index' } }),
  };
}
