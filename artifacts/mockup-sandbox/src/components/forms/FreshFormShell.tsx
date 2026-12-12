import { useEffect, useRef, useState, type CSSProperties, type FormEventHandler, type ReactNode } from "react";
import {
  ResponsiveModalClose,
  ResponsiveModalDescription,
  ResponsiveModalFooter,
  ResponsiveModalHeader,
  ResponsiveModalTitle,
} from "@/components/ui/responsive-modal";
import { Button } from "@/components/ui/button";
import { formSectionScrollTop, getFormSectionProgress, type FormSection } from "@/lib/form-sections";

interface FreshFormShellProps {
  mobile: boolean;
  title: string;
  titleIcon?: ReactNode;
  description: string;
  voice: ReactNode;
  sections: readonly FormSection[];
  beforeSections?: ReactNode;
  children: ReactNode;
  primary: ReactNode;
  secondaryLabel: string;
  submitting: boolean;
  onSubmit: FormEventHandler<HTMLFormElement>;
  formClassName: string;
  formTour?: string;
  footerTour?: string;
}

export function FreshFormShell({
  mobile, title, titleIcon, description, voice, sections, beforeSections,
  children, primary, secondaryLabel, submitting, onSubmit, formClassName,
  formTour, footerTour,
}: FreshFormShellProps) {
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
        {mobile && <FormSectionNavigation sections={sections} />}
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
  return mobile ? <FormSectionNavigation sections={sections} /> : null;
}

function FormSectionNavigation({ sections }: { sections: readonly FormSection[] }) {
  const navRef = useRef<HTMLElement>(null);
  const [progress, setProgress] = useState({ activeIndex: 0, percent: 0 });

  useEffect(() => {
    const form = navRef.current?.closest("form");
    if (!form) return;

    const update = () => {
      const topInset = getScrollInset(form);
      const sectionTops = sections.map(({ id }) => {
        const heading = form.ownerDocument.getElementById(id);
        return heading ? getSectionTop(form, heading) : form.scrollHeight;
      });
      const next = getFormSectionProgress(sectionTops, form.scrollTop, form.scrollHeight - form.clientHeight, topInset);
      setProgress((previous) =>
        previous.percent === next.percent && previous.activeIndex === next.activeIndex ? previous : next,
      );
    };
    const observer = new ResizeObserver(update);
    observer.observe(form);
    for (const child of form.children) observer.observe(child);
    form.addEventListener("scroll", update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      form.removeEventListener("scroll", update);
    };
  }, [sections]);

  return (
    <nav ref={navRef} className="fp-form-nav" aria-label="Form sections">
      <div
        className="fp-progress"
        role="progressbar"
        aria-label="Form scroll progress"
        aria-valuenow={progress.percent}
        style={{ "--fp-progress": `${progress.percent}%` } as CSSProperties}
      />
      <ul>
        {sections.map((section, index) => (
          <li key={section.id}>
            <a
              href={`#${section.id}`}
              aria-current={progress.activeIndex === index ? "location" : undefined}
              onClick={(event) => {
                const form = event.currentTarget.closest("form");
                const heading = form?.ownerDocument.getElementById(section.id);
                if (!form || !heading) return;
                event.preventDefault();
                heading.focus({ preventScroll: true });
                form.scrollTop = formSectionScrollTop(
                  getSectionTop(form, heading),
                  getScrollInset(form),
                  form.scrollHeight - form.clientHeight,
                );
              }}
            >
              {section.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function getSectionTop(form: HTMLFormElement, heading: HTMLElement) {
  return heading.getBoundingClientRect().top - form.getBoundingClientRect().top + form.scrollTop;
}

function getScrollInset(form: HTMLFormElement) {
  return Number.parseFloat(getComputedStyle(form).scrollPaddingTop) || 0;
}
