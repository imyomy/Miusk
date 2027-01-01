"use client";

import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";
import CheckIcon from "~icons/material-symbols/check-rounded";
import ChevronRightIcon from "~icons/material-symbols/chevron-right-rounded";
import * as React from "react";
import { SwitchThumb } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

const contextMenuItemClassName =
  "flex min-h-9 cursor-pointer select-none items-center gap-2.5 rounded-[18px] px-3 py-1.5 text-foreground text-sm outline-none transition-[border-radius,background-color,color] duration-250 ease-spring active:rounded-[10px] motion-reduce:transition-colors data-disabled:pointer-events-none data-highlighted:bg-accent data-inset:ps-9 data-[variant=destructive]:text-destructive-foreground data-highlighted:text-accent-foreground data-disabled:opacity-50 data-[variant=destructive]:data-highlighted:bg-destructive/12 data-[variant=destructive]:data-highlighted:text-destructive-foreground [&>svg:not([class*='size-'])]:size-4.5 [&>svg]:pointer-events-none [&>svg]:shrink-0 [&>svg]:text-muted-foreground data-[variant=destructive]:[&>svg]:text-destructive-foreground";

const checkedItemClassName =
  "data-checked:bg-selected data-checked:font-medium data-checked:text-selected-foreground data-checked:data-highlighted:bg-[color-mix(in_srgb,var(--selected),var(--foreground)_6%)] data-checked:[&>svg]:text-selected-foreground";

export const ContextMenu: typeof ContextMenuPrimitive.Root =
  ContextMenuPrimitive.Root;

export const ContextMenuPortal: typeof ContextMenuPrimitive.Portal =
  ContextMenuPrimitive.Portal;

export function ContextMenuTrigger({
  className,
  children,
  ...props
}: ContextMenuPrimitive.Trigger.Props): React.ReactElement {
  return (
    <ContextMenuPrimitive.Trigger
      className={className}
      data-slot="context-menu-trigger"
      {...props}
    >
      {children}
    </ContextMenuPrimitive.Trigger>
  );
}

export function ContextMenuPopup({
  children,
  className,
  sideOffset = 2,
  align = "start",
  alignOffset,
  side = "bottom",
  anchor,
  portalProps,
  ...props
}: ContextMenuPrimitive.Popup.Props & {
  align?: ContextMenuPrimitive.Positioner.Props["align"];
  sideOffset?: ContextMenuPrimitive.Positioner.Props["sideOffset"];
  alignOffset?: ContextMenuPrimitive.Positioner.Props["alignOffset"];
  side?: ContextMenuPrimitive.Positioner.Props["side"];
  anchor?: ContextMenuPrimitive.Positioner.Props["anchor"];
  portalProps?: ContextMenuPrimitive.Portal.Props;
}): React.ReactElement {
  return (
    <ContextMenuPortal {...portalProps}>
      <ContextMenuPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        anchor={anchor}
        className="z-50"
        data-slot="context-menu-positioner"
        side={side}
        sideOffset={sideOffset}
      >
        <ContextMenuPrimitive.Popup
          className={cn(
            "relative flex not-[class*='w-']:min-w-40 max-w-64 origin-(--transform-origin) rounded-[24px] border border-border/70 bg-popover text-popover-foreground shadow-lg/10 outline-none transition-[opacity,scale] duration-150 ease-out will-change-[opacity,scale] focus:outline-none data-ending-style:scale-96 data-instant:transition-none data-starting-style:scale-96 data-ending-style:opacity-0 data-starting-style:opacity-0 motion-reduce:transition-none dark:shadow-lg/40",
            className,
          )}
          data-slot="context-menu-popup"
          {...props}
        >
          <div className="flex max-h-(--available-height) w-full flex-col gap-0.5 overflow-y-auto p-1.5">
            {children}
          </div>
        </ContextMenuPrimitive.Popup>
      </ContextMenuPrimitive.Positioner>
    </ContextMenuPortal>
  );
}

export function ContextMenuGroup({
  className,
  ...props
}: ContextMenuPrimitive.Group.Props): React.ReactElement {
  return (
    <ContextMenuPrimitive.Group
      className={cn("flex flex-col gap-0.5", className)}
      data-slot="context-menu-group"
      {...props}
    />
  );
}

export function ContextMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: ContextMenuPrimitive.Item.Props & {
  inset?: boolean;
  variant?: "default" | "destructive";
}): React.ReactElement {
  return (
    <ContextMenuPrimitive.Item
      className={cn(contextMenuItemClassName, className)}
      data-inset={inset}
      data-slot="context-menu-item"
      data-variant={variant}
      {...props}
    />
  );
}

export function ContextMenuLinkItem({
  className,
  inset,
  variant = "default",
  closeOnClick = true,
  ...props
}: ContextMenuPrimitive.LinkItem.Props & {
  inset?: boolean;
  variant?: "default" | "destructive";
}): React.ReactElement {
  return (
    <ContextMenuPrimitive.LinkItem
      className={cn(contextMenuItemClassName, className)}
      closeOnClick={closeOnClick}
      data-inset={inset}
      data-slot="context-menu-link-item"
      data-variant={variant}
      {...props}
    />
  );
}

export function ContextMenuCheckboxItem({
  className,
  children,
  checked,
  variant = "default",
  ...props
}: ContextMenuPrimitive.CheckboxItem.Props & {
  variant?: "default" | "switch";
}): React.ReactElement {
  return (
    <ContextMenuPrimitive.CheckboxItem
      checked={checked}
      className={cn(
        contextMenuItemClassName,
        variant === "switch"
          ? "group/menu-switch justify-between gap-4 pe-2.5"
          : cn("justify-between gap-4", checkedItemClassName),
        className,
      )}
      data-slot="context-menu-checkbox-item"
      {...props}
    >
      {variant === "switch" ? (
        <>
          <span className="flex min-w-0 flex-1 items-center gap-2.5 [&>svg:not([class*='size-'])]:size-4.5 [&>svg]:shrink-0 [&>svg]:text-muted-foreground">
            {children}
          </span>
          <ContextMenuPrimitive.CheckboxItemIndicator
            className="inline-flex h-6 w-10 shrink-0 items-center rounded-full border-2 p-0.5 transition-colors duration-200 data-checked:border-primary data-unchecked:border-muted-foreground data-checked:bg-primary data-unchecked:bg-muted"
            keepMounted
            render={(indicatorProps, { checked }) => (
              <span {...indicatorProps}>
                <SwitchThumb
                  checked={checked}
                  className="size-4 group-active/menu-switch:not-group-data-disabled/menu-switch:scale-110 [&>svg]:size-3"
                  travel={16}
                />
              </span>
            )}
          />
        </>
      ) : (
        <>
          <span className="flex min-w-0 flex-1 items-center gap-2.5 [&>svg:not([class*='size-'])]:size-4.5 [&>svg]:shrink-0">
            {children}
          </span>
          <ContextMenuPrimitive.CheckboxItemIndicator className="ms-auto flex shrink-0 items-center">
            <CheckIcon aria-hidden="true" className="size-4" />
          </ContextMenuPrimitive.CheckboxItemIndicator>
        </>
      )}
    </ContextMenuPrimitive.CheckboxItem>
  );
}

export function ContextMenuRadioGroup({
  className,
  ...props
}: ContextMenuPrimitive.RadioGroup.Props): React.ReactElement {
  return (
    <ContextMenuPrimitive.RadioGroup
      className={cn("flex flex-col gap-0.5", className)}
      data-slot="context-menu-radio-group"
      {...props}
    />
  );
}

export function ContextMenuRadioItem({
  className,
  children,
  ...props
}: ContextMenuPrimitive.RadioItem.Props): React.ReactElement {
  return (
    <ContextMenuPrimitive.RadioItem
      className={cn(
        contextMenuItemClassName,
        "justify-between gap-4",
        checkedItemClassName,
        className,
      )}
      data-slot="context-menu-radio-item"
      {...props}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2.5 [&>svg:not([class*='size-'])]:size-4.5 [&>svg]:shrink-0">
        {children}
      </span>
      <ContextMenuPrimitive.RadioItemIndicator className="ms-auto flex shrink-0 items-center">
        <CheckIcon aria-hidden="true" className="size-4" />
      </ContextMenuPrimitive.RadioItemIndicator>
    </ContextMenuPrimitive.RadioItem>
  );
}

export function ContextMenuGroupLabel({
  className,
  inset,
  ...props
}: ContextMenuPrimitive.GroupLabel.Props & {
  inset?: boolean;
}): React.ReactElement {
  return (
    <ContextMenuPrimitive.GroupLabel
      className={cn(
        "px-3 pt-1.5 pb-1 font-medium text-muted-foreground text-xs truncate data-inset:ps-9",
        className,
      )}
      data-inset={inset}
      data-slot="context-menu-label"
      {...props}
    />
  );
}

export function ContextMenuSeparator({
  className,
  ...props
}: ContextMenuPrimitive.Separator.Props): React.ReactElement {
  return (
    <ContextMenuPrimitive.Separator
      className={cn("mx-2.5 my-1 h-px bg-border", className)}
      data-slot="context-menu-separator"
      {...props}
    />
  );
}

export function ContextMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"kbd">): React.ReactElement {
  return (
    <kbd
      className={cn(
        "ms-auto ps-4 font-mono text-muted-foreground text-xs",
        className,
      )}
      data-slot="context-menu-shortcut"
      {...props}
    />
  );
}

export function ContextMenuSub(
  props: ContextMenuPrimitive.SubmenuRoot.Props,
): React.ReactElement {
  return (
    <ContextMenuPrimitive.SubmenuRoot data-slot="context-menu-sub" {...props} />
  );
}

export function ContextMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: ContextMenuPrimitive.SubmenuTrigger.Props & {
  inset?: boolean;
}): React.ReactElement {
  return (
    <ContextMenuPrimitive.SubmenuTrigger
      className={cn(
        contextMenuItemClassName,
        "data-popup-open:bg-accent data-popup-open:text-accent-foreground",
        className,
      )}
      data-inset={inset}
      data-slot="context-menu-sub-trigger"
      {...props}
    >
      {children}
      <ChevronRightIcon
        aria-hidden="true"
        className="ms-auto size-4 text-muted-foreground rtl:rotate-180"
      />
    </ContextMenuPrimitive.SubmenuTrigger>
  );
}

export function ContextMenuSubPopup({
  className,
  sideOffset = 4,
  alignOffset = -6,
  align = "start",
  ...props
}: ContextMenuPrimitive.Popup.Props & {
  align?: ContextMenuPrimitive.Positioner.Props["align"];
  sideOffset?: ContextMenuPrimitive.Positioner.Props["sideOffset"];
  alignOffset?: ContextMenuPrimitive.Positioner.Props["alignOffset"];
}): React.ReactElement {
  return (
    <ContextMenuPopup
      align={align}
      alignOffset={alignOffset}
      className={className}
      data-slot="context-menu-sub-content"
      side="inline-end"
      sideOffset={sideOffset}
      {...props}
    />
  );
}

export { ContextMenuPrimitive };
