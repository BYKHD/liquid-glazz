import {
  Children, cloneElement, isValidElement, useMemo, version,
  type HTMLAttributes, type ReactElement, type ReactNode, type Ref, type RefCallback,
} from "react";

export interface HostProps extends HTMLAttributes<HTMLElement> {
  asChild?: boolean;
}

type SlottedProps = HostProps & { ref?: Ref<HTMLElement> };

// React 19 moved ref into props and recognises inert as a boolean. React 18
// forwards inert as a custom attribute and stores a child's ref on the element.
const modernReact = Number.parseInt(version, 10) >= 19;
export const inertProps = { inert: modernReact ? true : "" } as { inert: boolean };

function composeRefs(refs: Array<Ref<HTMLElement> | undefined>): RefCallback<HTMLElement> {
  let cleanups: Array<() => void> = [];
  return node => {
    for (const cleanup of cleanups) cleanup();
    cleanups = [];
    if (!node) return;
    for (const ref of refs) {
      if (typeof ref === "function") {
        const cleanup = ref(node);
        cleanups.push(typeof cleanup === "function" ? cleanup : () => { ref(null); });
      } else if (ref) {
        ref.current = node;
        cleanups.push(() => { ref.current = null; });
      }
    }
  };
}

function mergeProps(host: HostProps, child: SlottedProps) {
  const merged = { ...host, ...child };
  if (host.className && child.className) merged.className = host.className + " " + child.className;
  if (host.style && child.style) merged.style = { ...host.style, ...child.style };
  for (const name of Object.keys(host) as (keyof HostProps)[]) {
    const outer = host[name];
    const inner = child[name];
    if (/^on[A-Z]/.test(name) && typeof outer === "function" && typeof inner === "function") {
      Object.assign(merged, {
        [name]: (...args: unknown[]) => {
          Reflect.apply(inner, undefined, args);
          Reflect.apply(outer, undefined, args);
        },
      });
    }
  }
  return merged;
}

interface HostOptions {
  props: HostProps;
  forwarded: Ref<HTMLElement> | undefined;
  register?: RefCallback<HTMLElement>;
  attributes?: Record<string, string | undefined>;
  firstChild?: ReactNode;
}

// Keep a group's surface in a stable sibling slot, including under identity.
// The original member stays mounted and retains focus across variant changes.
export function Host({ props, forwarded, register, attributes, firstChild }: HostOptions) {
  const { asChild, children, ...host } = props;
  const child = asChild ? Children.only(children) as ReactElement<SlottedProps> : null;
  if (child && (!isValidElement(child) || typeof child.type === "symbol")) {
    throw new Error("asChild requires a single element that forwards its props and ref");
  }
  const childRef = modernReact ? child?.props.ref : (child as { ref?: Ref<HTMLElement> } | null)?.ref;
  const ref = useMemo(() => composeRefs([register, forwarded, childRef]), [register, forwarded, childRef]);
  if (child) {
    const merged = { ...mergeProps(host, child.props), ...attributes, ref };
    if (firstChild === undefined) return cloneElement(child, merged);
    return cloneElement(child, merged, <>{firstChild}{child.props.children}</>);
  }
  return <div {...host} {...attributes} ref={ref}>{firstChild}{children}</div>;
}
