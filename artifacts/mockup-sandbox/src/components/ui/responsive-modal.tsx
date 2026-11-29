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

function useResponsiveModalMobile() {
  return React.useContext(ResponsiveModalContext)
}

type ResponsiveModalProps = React.ComponentProps<typeof DialogPrimitive.Root>

function ResponsiveModal({ children, ...props }: ResponsiveModalProps) {
  const isMobile = useIsMobile()

  return (
    <ResponsiveModalContext.Provider value={isMobile}>
      {isMobile ? (
        <Drawer {...props}>{children}</Drawer>
      ) : (
        <Dialog {...props}>{children}</Dialog>
      )}
    </ResponsiveModalContext.Provider>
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
>(({ className, children, ...props }, ref) => {
  const isMobile = useResponsiveModalMobile()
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
    <DialogContent ref={ref} className={className} {...props}>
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
