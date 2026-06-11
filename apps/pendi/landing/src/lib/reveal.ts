/** Tiny scroll-reveal: adds .is-in when the element enters the viewport.
 *  One shared IntersectionObserver; ~300 bytes instead of a tween library. */
let io: IntersectionObserver | undefined;

export function reveal(node: HTMLElement, delay = 0) {
	node.classList.add('reveal');
	node.style.setProperty('--reveal-delay', `${delay}ms`);
	io ??= new IntersectionObserver(
		(entries) => {
			for (const e of entries) {
				if (e.isIntersecting) {
					(e.target as HTMLElement).classList.add('is-in');
					io?.unobserve(e.target);
				}
			}
		},
		{ rootMargin: '0px 0px -10% 0px', threshold: 0.1 }
	);
	io.observe(node);
	return {
		destroy() {
			io?.unobserve(node);
		}
	};
}
