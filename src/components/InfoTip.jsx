import React, { useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from '@/components/ui/tooltip';

/**
 * An (i) button that explains the control beside it.
 *
 * Radix tooltips open on hover and keyboard focus only — a tap on a phone
 * closes them rather than opening them, and a phone is where this app is used.
 * So the tooltip is controlled and a click toggles it. Radix's own pointerdown
 * and click handlers, which close it, are kept from doing so; a tap anywhere
 * but the trigger dismisses it through the content's outside-pointer handling.
 */
export function InfoTip({ label, children, side = 'top' }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const pressing = useRef(false);
  const press = useRef(null); // { type, wasOpen } from pointerdown until its click

  return (
    <TooltipProvider delayDuration={200}>
      <Tooltip open={open} onOpenChange={(next) => { if (!pressing.current) setOpen(next); }}>
        <TooltipTrigger
          asChild
          // Radix's pointerdown, which runs straight after this one, closes an
          // open tooltip, and the click would then open it straight back. So
          // what it asks for is ignored. Not preventDefault, which would stop
          // it too: WebKit then sends no click for a tap, and nothing opened.
          onPointerDown={(e) => {
            press.current = { type: e.pointerType, wasOpen: open };
            pressing.current = true;
            queueMicrotask(() => { pressing.current = false; });
          }}
          // On the Trigger rather than the button: Radix only skips its own
          // handler for a prevented event it composed itself, and asChild's
          // Slot runs a child's handler and Radix's both regardless.
          onClick={(e) => {
            e.preventDefault();
            // A mouse has already opened it by hovering, so a click there
            // must not be what closes it; moving away does that. Both answers
            // come from the press: WebKit can call the click after a tap a
            // mouse's, and the tap's own focus has opened it by now.
            const { type, wasOpen } = press.current || { wasOpen: open };
            press.current = null;
            setOpen(type === 'mouse' || !wasOpen);
          }}
        >
          <button
            ref={triggerRef}
            type="button"
            aria-label={label}
            // Below md, index.css raises every button to 44x44. The negative
            // margin gives back the space that adds around a 14px icon, so it
            // sits beside its label instead of a thumb's width away from it.
            className="inline-flex items-center justify-center rounded-full max-md:-mx-3 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
          >
            <Info className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </TooltipTrigger>
        <TooltipContent
          side={side}
          align="start"
          alignOffset={-8}
          collisionPadding={12}
          className="max-w-[min(20rem,calc(100vw-24px))] leading-relaxed"
          // The trigger is outside the content, so a tap on it would also
          // dismiss — and the click right after would reopen it. The click is
          // what toggles, so the trigger does not count as outside.
          onPointerDownOutside={(e) => {
            if (triggerRef.current?.contains(e.target)) e.preventDefault();
          }}
        >
          {children}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
