export interface FormSection {
  id: string;
  label: string;
}

export function formSectionScrollTop(
  sectionTop: number,
  topInset: number,
  maxScrollTop: number,
) {
  return Math.max(0, Math.min(sectionTop - topInset, maxScrollTop));
}

export function getFormSectionProgress(
  sectionTops: readonly number[],
  scrollTop: number,
  maxScrollTop: number,
  topInset: number,
) {
  let activeIndex = sectionTops.length > 0 ? 0 : -1;
  if (maxScrollTop <= 0) return { activeIndex, percent: 0 };

  const position = Math.max(0, Math.min(scrollTop, maxScrollTop));
  for (let index = 1; index < sectionTops.length; index++) {
    if (position + 1 < formSectionScrollTop(sectionTops[index], topInset, maxScrollTop)) break;
    activeIndex = index;
  }

  return { activeIndex, percent: Math.round((position / maxScrollTop) * 100) };
}
