import type { FormEventHandler, ReactNode } from "react";
import {
  ResponsiveModalClose,
  ResponsiveModalDescription,
  ResponsiveModalFooter,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
} from "@/components/ui/responsive-modal";
import { Button } from "@/components/ui/button";
import type { FormSection } from "@/lib/form-sections";

interface FreshFormContentProps {
  mobile: boolean;
  sections: readonly FormSection[];
  beforeSections?: ReactNode;
  children: ReactNode;
  onSubmit: FormEventHandler<HTMLFormElement>;
  formClassName: string;
}

type FreshFormShellProps = FreshFormContentProps & ({
  page?: never;
  title: string;
  titleIcon?: ReactNode;
  description: string;
  voice: ReactNode;
  primary: ReactNode;
  secondaryLabel: string;
  submitting: boolean;
  formTour?: string;
  footerTour?: string;
} | {
  page: { heading: ReactNode; notice?: ReactNode; footer: ReactNode };
});

export function FreshFormShell(props: FreshFormShellProps) {
  const { beforeSections, children, onSubmit, formClassName } = props;
  if (props.page) {
    return (
      <>
        {props.page.heading}
        {props.page.notice}
        <form onSubmit={onSubmit} className={formClassName}>
          {beforeSections}
          {children}
          {props.page.footer}
        </form>
      </>
    );
  }

  const { title, titleIcon, description, voice, primary, secondaryLabel, submitting, formTour, footerTour } = props;
  return (
    <>
      <ResponsiveModalHeader>
        <ResponsiveModalTitle className={titleIcon ? "flex items-center gap-2 text-xl" : undefined}>
          {titleIcon} {title}
        </ResponsiveModalTitle>
        <ResponsiveModalDescription>{description}</ResponsiveModalDescription>
      </ResponsiveModalHeader>
      <form data-tour={formTour} onSubmit={onSubmit} className={formClassName}>
        {voice}
        {beforeSections}
        {children}
        <ResponsiveModalFooter
          data-tour={footerTour}
          className="sticky bottom-0 z-10 -mx-4 border-t border-line-soft bg-card/95 px-4 py-3 backdrop-blur md:static md:mx-0 md:border-0 md:bg-transparent md:p-0"
        >
          <ResponsiveModalClose asChild>
            <Button type="button" variant="outline" disabled={submitting}>{secondaryLabel}</Button>
          </ResponsiveModalClose>
          {primary}
        </ResponsiveModalFooter>
      </form>
    </>
  );
}

export function FreshFormSection({ mobile, section, children }: {
  mobile: boolean;
  section?: FormSection;
  children: ReactNode;
}) {
  if (!mobile) return <>{children}</>;
  if (!section) return <div className="fp-card fp-form-section">{children}</div>;

  return (
    <section className="fp-card fp-form-section" aria-labelledby={section.id}>
      <h3 id={section.id} tabIndex={-1}>{section.label}</h3>
      {children}
    </section>
  );
}

export function FreshFormNavigation({ mobile, sections }: {
  mobile: boolean;
  sections: readonly FormSection[];
}) {
  return null;
}
