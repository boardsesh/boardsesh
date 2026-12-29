// `expo-router/native-tabs` for a jsdom test: each trigger a section, its parts readable as data attributes.
import { Children, createElement, isValidElement, type ReactNode } from 'react';

export function nativeTabsStub() {
  const Trigger = Object.assign(
    ({
      name,
      hidden,
      role,
      prominent,
      disableAutomaticSearchActivation,
      accessibilityLabel,
      children,
    }: {
      accessibilityLabel?: string;
      name: string;
      hidden?: boolean;
      role?: string;
      prominent?: boolean;
      disableAutomaticSearchActivation?: boolean;
      children?: ReactNode;
    }) =>
      // Model NativeTabs: a `hidden` trigger declares the route but is not a tab.
      hidden
        ? null
        : createElement(
            'section',
            {
              'data-trigger': name,
              'data-tab-role': role,
              'data-spoken': accessibilityLabel,
              'data-prominent': String(prominent ?? false),
              'data-search-activation-disabled': disableAutomaticSearchActivation,
            },
            children,
          ),
    {
      Icon: ({ sf, src }: { sf?: unknown; src?: unknown }) =>
        createElement('span', { 'data-icon': 'true', 'data-sf': JSON.stringify(sf), 'data-src': JSON.stringify(src) }),
      Label: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
      Badge: ({ children, selectedBackgroundColor }: { children?: ReactNode; selectedBackgroundColor?: string }) =>
        createElement(
          'span',
          { 'data-badge': 'true', 'data-selected-background-color': selectedBackgroundColor ?? '' },
          children,
        ),
    },
  );

  const NativeTabs = Object.assign(
    ({
      children,
      disableTransparentOnScrollEdge,
      minimizeBehavior,
      iconColor,
      labelStyle,
      tintColor,
      badgeBackgroundColor,
      unstable_nativeProps,
      sidebarAdaptable,
    }: {
      children?: ReactNode;
      sidebarAdaptable?: boolean;
      disableTransparentOnScrollEdge?: boolean;
      minimizeBehavior?: string;
      iconColor?: unknown;
      labelStyle?: unknown;
      tintColor?: unknown;
      badgeBackgroundColor?: string;
      unstable_nativeProps?: { ios?: { bottomAccessoryHidden?: boolean } };
    }) => {
      // Expo validates every declared screen before hiding any tab items. A
      // hidden trigger still registers a route and must not duplicate its name.
      const triggers = Children.toArray(children).filter(
        (child) => isValidElement<{ name: string; hidden?: boolean }>(child) && child.type === Trigger,
      );
      const names = triggers.map((child) => (isValidElement<{ name: string }>(child) ? child.props.name : ''));
      if (new Set(names).size !== names.length) {
        throw new Error(`Screen names must be unique: ${names.join(',')}`);
      }
      return createElement(
        'nav',
        {
          'data-tabs': 'true',
          'data-disable-transparent-on-scroll-edge': String(disableTransparentOnScrollEdge),
          'data-registered-trigger-names': JSON.stringify(names),
          'data-sidebar-adaptable': String(sidebarAdaptable ?? false),
          'data-minimize-behavior': minimizeBehavior ?? '',
          'data-icon-color': JSON.stringify(iconColor),
          'data-label-style': JSON.stringify(labelStyle),
          'data-tint-color': typeof tintColor === 'string' ? tintColor : '',
          'data-badge-background-color': badgeBackgroundColor ?? '',
          'data-bottom-accessory-hidden': String(unstable_nativeProps?.ios?.bottomAccessoryHidden ?? false),
        },
        children,
      );
    },
    {
      BottomAccessory: ({ children }: { children?: ReactNode }) =>
        createElement('div', { 'data-bottom-accessory': 'true' }, children),
      Trigger,
    },
  );

  return { NativeTabs };
}
