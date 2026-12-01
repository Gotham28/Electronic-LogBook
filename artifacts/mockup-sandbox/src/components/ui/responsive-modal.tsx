import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"

import { cn } from "@/lib/utils"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer"

const ResponsiveModalContext = React.createContext<boolean>(false)
const MobileFormContext = React.createContext<{ fullScreen: boolean; markDirty: () => void }>({ fullScreen: false, markDirty: () => {} })

function useResponsiveModalMobile() {
  return React.useContext(ResponsiveModalContext)
}

type ResponsiveModalProps = React.ComponentProps<typeof DialogPrimitive.Root> & {
  presentation?: "form" | "sheet"
  unsavedKey?: string
}

function ResponsiveModal({ children, presentation = "sheet", unsavedKey, onOpenChange, ...props }: ResponsiveModalProps) {
  const isMobile = useIsMobile()
  const fullScreen = isMobile && presentation === "form"
  const useDrawer = isMobile && !fullScreen
  const dirty = React.useRef(false)
  const initialKey = React.useRef(unsavedKey)
  React.useEffect(() => {
    dirty.current = false
    initialKey.current = unsavedKey
    // Capture the opening values, rather than resetting the baseline on every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open])
  React.useEffect(() => {
    if (!fullScreen || !props.open) return
    const warn = (event: BeforeUnloadEvent) => {
      if (!dirty.current && initialKey.current === unsavedKey) return
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [fullScreen, props.open, unsavedKey])
  const changeOpen = (open: boolean) => {
    if (!open && fullScreen && (dirty.current || initialKey.current !== unsavedKey)
      && !window.confirm("Discard your unsaved changes?")) return
    if (!open) dirty.current = false
    onOpenChange?.(open)
  }

  return (
    <MobileFormContext.Provider value={{ fullScreen, markDirty: () => { dirty.current = true } }}>
    <ResponsiveModalContext.Provider value={useDrawer}>
      {useDrawer ? (
        <Drawer {...props} onOpenChange={changeOpen}>{children}</Drawer>
      ) : (
        <Dialog {...props} onOpenChange={changeOpen}>{children}</Dialog>
      )}
    </ResponsiveModalContext.Provider>
    </MobileFormContext.Provider>
  )
}

const ResponsiveModalTrigger = React.forwardRef<
  React.ElementRef<typeof DialogTrigger>,
  React.ComponentPropsWithoutRef<typeof DialogTrigger>
>((props, ref) => {
  const isMobile = useResponsiveModalMobile()
  return isMobile ? (
    <DrawerTrigger ref={ref} {...props} />
  ) : (
    <DialogTrigger ref={ref} {...props} />
  )
})
ResponsiveModalTrigger.displayName = "ResponsiveModalTrigger"

const ResponsiveModalClose = React.forwardRef<
  React.ElementRef<typeof DialogClose>,
  React.ComponentPropsWithoutRef<typeof DialogClose>
>((props, ref) => {
  const isMobile = useResponsiveModalMobile()
  return isMobile ? (
    <DrawerClose ref={ref} {...props} />
  ) : (
    <DialogClose ref={ref} {...props} />
  )
})
ResponsiveModalClose.displayName = "ResponsiveModalClose"

const ResponsiveModalContent = React.forwardRef<
  React.ElementRef<typeof DialogContent>,
  React.ComponentPropsWithoutRef<typeof DialogContent>
>(({ className, children, onInputCapture, onChangeCapture, ...props }, ref) => {
  const isMobile = useResponsiveModalMobile()
  const { fullScreen, markDirty } = React.useContext(MobileFormContext)
  if (isMobile) {
    return (
      <DrawerContent
        ref={ref}
        className={cn(
          "max-h-[90dvh] w-full max-w-none overflow-y-auto rounded-t-[20px] border-card-edge bg-card px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-1",
          className
        )}
        {...props}
      >
        {children}
      </DrawerContent>
    )
  }
  return (
    <DialogContent ref={ref} data-mobile-form={fullScreen || undefined} className={className}
      onInputCapture={(event) => { markDirty(); onInputCapture?.(event) }}
      onChangeCapture={(event) => { markDirty(); onChangeCapture?.(event) }} {...props}>
      {children}
    </DialogContent>
  )
})
ResponsiveModalContent.displayName = "ResponsiveModalContent"

function ResponsiveModalHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  const isMobile = useResponsiveModalMobile()
  return isMobile ? (
    <DrawerHeader className={cn("px-0 pb-2 pt-3 text-left", className)} {...props} />
  ) : (
    <DialogHeader className={className} {...props} />
  )
}
ResponsiveModalHeader.displayName = "ResponsiveModalHeader"

function ResponsiveModalFooter({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  const isMobile = useResponsiveModalMobile()
  return isMobile ? (
    <DrawerFooter className={cn("px-0 pb-0 pt-3", className)} {...props} />
  ) : (
    <DialogFooter className={className} {...props} />
  )
}
ResponsiveModalFooter.displayName = "ResponsiveModalFooter"

const ResponsiveModalTitle = React.forwardRef<
  React.ElementRef<typeof DialogTitle>,
  React.ComponentPropsWithoutRef<typeof DialogTitle>
>(({ className, ...props }, ref) => {
  const isMobile = useResponsiveModalMobile()
  return isMobile ? (
    <DrawerTitle ref={ref} className={className} {...props} />
  ) : (
    <DialogTitle ref={ref} className={className} {...props} />
  )
})
ResponsiveModalTitle.displayName = "ResponsiveModalTitle"

const ResponsiveModalDescription = React.forwardRef<
  React.ElementRef<typeof DialogDescription>,
  React.ComponentPropsWithoutRef<typeof DialogDescription>
>(({ className, ...props }, ref) => {
  const isMobile = useResponsiveModalMobile()
  return isMobile ? (
    <DrawerDescription ref={ref} className={className} {...props} />
  ) : (
    <DialogDescription ref={ref} className={className} {...props} />
  )
})
ResponsiveModalDescription.displayName = "ResponsiveModalDescription"

export {
  ResponsiveModal,
  ResponsiveModalTrigger,
  ResponsiveModalClose,
  ResponsiveModalContent,
  ResponsiveModalHeader,
  ResponsiveModalFooter,
  ResponsiveModalTitle,
  ResponsiveModalDescription,
}
