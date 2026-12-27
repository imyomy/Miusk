"use client";

import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";
import * as m from "motion/react-m";
import type React from "react";
import { SPRING_FAST } from "@/lib/motion";
import { cn } from "@/lib/utils";

export function RadioGroup({
  className,
  ...props
}: RadioGroupPrimitive.Props): React.ReactElement {
  return (
    <RadioGroupPrimitive
      className={cn("flex flex-col gap-3", className)}
      data-slot="radio-group"
      {...props}
    />
  );
}

export function Radio({
  className,
  ...props
}: RadioPrimitive.Root.Props): React.ReactElement {
  return (
    <RadioPrimitive.Root
      className={cn(
        "relative inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full border-2 border-muted-foreground/60 bg-transparent text-primary-foreground outline-none transition-[transform,background-color,border-color,box-shadow] duration-250 ease-spring motion-reduce:transition-colors pointer-coarse:after:absolute pointer-coarse:after:size-11 motion-safe:active:scale-92",
        "not-aria-invalid:hover:border-primary/80 not-aria-invalid:hover:bg-primary/8 not-aria-invalid:hover:ring-4 not-aria-invalid:hover:ring-primary/12 not-aria-invalid:focus-visible:border-primary not-aria-invalid:focus-visible:ring-4 not-aria-invalid:focus-visible:ring-primary/24",
        "not-aria-invalid:data-checked:border-primary not-aria-invalid:data-checked:bg-primary not-aria-invalid:data-checked:hover:border-primary/90 not-aria-invalid:data-checked:hover:bg-primary/90",
        "aria-invalid:border-destructive aria-invalid:bg-destructive/8 aria-invalid:hover:ring-4 aria-invalid:hover:ring-destructive/14 aria-invalid:focus-visible:border-destructive aria-invalid:focus-visible:ring-4 aria-invalid:focus-visible:ring-destructive/28 aria-invalid:data-checked:bg-destructive aria-invalid:data-checked:text-white dark:aria-invalid:data-checked:text-background",
        "data-disabled:pointer-events-none data-disabled:cursor-not-allowed data-disabled:opacity-50",
        className,
      )}
      data-slot="radio"
      {...props}
    >
      <RadioPrimitive.Indicator
        className="pointer-events-none flex items-center justify-center"
        data-slot="radio-indicator"
        keepMounted
        render={(
          indicatorProps: React.ComponentProps<"span">,
          state: RadioPrimitive.Indicator.State,
        ) => (
          <span {...indicatorProps}>
            <m.span
              animate={{
                opacity: state.checked ? 1 : 0,
                scale: state.checked ? 1 : 0.35,
              }}
              className="size-2 rounded-full bg-current"
              initial={false}
              transition={SPRING_FAST}
            />
          </span>
        )}
      />
    </RadioPrimitive.Root>
  );
}

export { RadioGroupPrimitive, RadioPrimitive, Radio as RadioGroupItem };
