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
  const { mobile, sections, beforeSections, children, onSubmit, formClassName } = props;
  if (props.page) {
    return (
      <>
        {props.page.heading}
        {props.page.notice}
        <form onSubmit={onSubmit} className={formClassName}>
          {beforeSections}
          {mobile && <FormSectionNavigation sections={sections} scrollPage />}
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

function FormSectionNavigation({ sections, scrollPage = false }: { sections: readonly FormSection[]; scrollPage?: boolean }) {
  const navRef = useRef<HTMLElement>(null);
  const [progress, setProgress] = useState({ activeIndex: 0, percent: 0 });

  useEffect(() => {
    const nav = navRef.current;
    const form = nav?.closest("form");
    if (!nav || !form) return;
    const scroller = scrollPage ? getPageScroller(form) : form;
    const scrollTarget = scroller === document.scrollingElement ? document : scroller;

    const update = () => {
      const topInset = getScrollInset(scroller, scrollPage ? nav : undefined);
      const sectionTops = sections.map(({ id }) => {
        const heading = form.ownerDocument.getElementById(id);
        return heading ? getSectionTop(scroller, heading) : scroller.scrollHeight;
      });
      const next = getFormSectionProgress(sectionTops, scroller.scrollTop, scroller.scrollHeight - scroller.clientHeight, topInset);
      setProgress((previous) =>
        previous.percent === next.percent && previous.activeIndex === next.activeIndex ? previous : next,
      );
    };
    const observer = new ResizeObserver(update);
    observer.observe(form);
    if (scroller !== form) observer.observe(scroller);
    for (const child of form.children) observer.observe(child);
    scrollTarget.addEventListener("scroll", update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      scrollTarget.removeEventListener("scroll", update);
    };
  }, [sections, scrollPage]);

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
                const scroller = scrollPage ? getPageScroller(form) : form;
                scroller.scrollTop = formSectionScrollTop(
                  getSectionTop(scroller, heading),
                  getScrollInset(scroller, scrollPage ? navRef.current ?? undefined : undefined),
                  scroller.scrollHeight - scroller.clientHeight,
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

function getPageScroller(form: HTMLFormElement): Element {
  let parent = form.parentElement;
  while (parent && parent !== document.body) {
    if (/^(auto|scroll|overlay)$/.test(getComputedStyle(parent).overflowY)) return parent;
    parent = parent.parentElement;
  }
  return document.scrollingElement ?? document.documentElement;
}

function getSectionTop(scroller: Element, heading: HTMLElement) {
  const viewportTop = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
  return heading.getBoundingClientRect().top - viewportTop + scroller.scrollTop;
}

function getScrollInset(scroller: Element, pageNav?: HTMLElement) {
  if (!pageNav) return Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0;
  const style = getComputedStyle(pageNav);
  return style.position === "sticky" ? (Number.parseFloat(style.top) || 0) + pageNav.offsetHeight + 8 : 8;
}
