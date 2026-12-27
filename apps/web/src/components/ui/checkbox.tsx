"use client";

import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import * as m from "motion/react-m";
import CheckIcon from "~icons/material-symbols/check-rounded";
import RemoveIcon from "~icons/material-symbols/remove-rounded";
import type React from "react";
import { SPRING_FAST } from "@/lib/motion";
import { cn } from "@/lib/utils";

export function Checkbox({
  className,
  ...props
}: CheckboxPrimitive.Root.Props): React.ReactElement {
  return (
    <CheckboxPrimitive.Root
      className={cn(
        "relative inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-[7px] border-2 border-muted-foreground/60 bg-transparent text-primary-foreground outline-none transition-[border-radius,transform,background-color,border-color,box-shadow] duration-250 ease-spring motion-reduce:transition-colors pointer-coarse:after:absolute pointer-coarse:after:size-11 active:scale-92 active:rounded-[5px]",
        "not-aria-invalid:hover:border-primary/80 not-aria-invalid:hover:bg-primary/8 not-aria-invalid:hover:ring-4 not-aria-invalid:hover:ring-primary/12 not-aria-invalid:focus-visible:border-primary not-aria-invalid:focus-visible:ring-4 not-aria-invalid:focus-visible:ring-primary/24",
        "not-aria-invalid:data-checked:border-primary not-aria-invalid:data-checked:bg-primary not-aria-invalid:data-checked:hover:border-primary/90 not-aria-invalid:data-checked:hover:bg-primary/90",
        "not-aria-invalid:data-indeterminate:border-primary not-aria-invalid:data-indeterminate:bg-primary not-aria-invalid:data-indeterminate:hover:border-primary/90 not-aria-invalid:data-indeterminate:hover:bg-primary/90",
        "aria-invalid:border-destructive aria-invalid:bg-destructive/8 aria-invalid:hover:ring-4 aria-invalid:hover:ring-destructive/14 aria-invalid:focus-visible:border-destructive aria-invalid:focus-visible:ring-4 aria-invalid:focus-visible:ring-destructive/28 aria-invalid:data-checked:bg-destructive aria-invalid:data-checked:text-white aria-invalid:data-indeterminate:bg-destructive aria-invalid:data-indeterminate:text-white dark:aria-invalid:data-checked:text-background dark:aria-invalid:data-indeterminate:text-background",
        "data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-disabled:opacity-50",
        className,
      )}
      data-slot="checkbox"
      {...props}
    >
      <CheckboxPrimitive.Indicator
        className="pointer-events-none flex items-center justify-center"
        data-slot="checkbox-indicator"
        keepMounted
        render={(
          indicatorProps: React.ComponentProps<"span">,
          state: CheckboxPrimitive.Indicator.State,
        ) => {
          const active = state.checked || state.indeterminate;
          return (
            <span {...indicatorProps}>
              <m.span
                animate={{
                  opacity: active ? 1 : 0,
                  scale: active ? 1 : 0.45,
                }}
                className="flex items-center justify-center"
                initial={false}
                transition={SPRING_FAST}
              >
                {state.indeterminate ? (
                  <RemoveIcon aria-hidden="true" className="size-4" />
                ) : (
                  <CheckIcon aria-hidden="true" className="size-4" />
                )}
              </m.span>
            </span>
          );
        }}
      />
    </CheckboxPrimitive.Root>
  );
}

export { CheckboxPrimitive };
