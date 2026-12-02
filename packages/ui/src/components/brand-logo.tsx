// The paths are from the approved Orvano logo SVGs in assets/brand.
export function BrandLogo() {
  return (
    <svg
      aria-hidden="true"
      className="orvano-brand-logo"
      data-slot="brand-logo"
      viewBox="0 0 234 64"
      width="234"
      height="64"
      focusable="false"
    >
      <path
        fill="var(--orvano-logo-primary)"
        d="M30 6H48L38 19H32Q29 19 27 22L20 32 29 44 21 55 7 37Q3 32 7 27L21 10Q24 6 30 6Z"
      />
      <path
        fill="var(--orvano-logo-secondary)"
        d="M34 58H16L26 45H32Q35 45 37 42L44 32 35 20 43 9 57 27Q61 32 57 37L43 54Q40 58 34 58Z"
      />
      <g
        fill="var(--orvano-logo-wordmark)"
        transform="translate(75 48) scale(0.02294921875 -0.02294921875)"
      >
        <path
          transform="translate(0 0)"
          d="M766 -24C1165 -24 1460 279 1460 744C1460 1211 1165 1514 766 1514C367 1514 72 1211 72 744C72 280 367 -24 766 -24ZM766 213C522 213 338 404 338 744C338 1085 522 1277 766 1277C1009 1277 1193 1085 1193 744C1193 404 1009 213 766 213Z"
        />
        <path
          transform="translate(1502 0)"
          d="M112 0H364V598C364 763 457 846 577 846C627 846 677 841 696 838V1062C676 1064 648 1066 614 1066C478 1066 397 1002 358 881H355V1056H112Z"
        />
        <path
          transform="translate(2201 0)"
          d="M415 0H691L1088 1056H824L634 506C607 423 582 339 557 256C531 339 505 423 478 506L285 1056H18Z"
        />
        <path
          transform="translate(3277 0)"
          d="M434 -17C606 -17 695 55 745 149H749V0H997V720C997 940 834 1077 559 1077C283 1077 111 938 99 728H342C349 817 431 881 554 881C675 881 747 817 747 727V719C747 647 680 644 484 622C266 599 69 540 69 300C69 89 224 -17 434 -17ZM496 170C386 170 315 219 315 302C315 398 407 437 515 453C619 469 717 485 748 505V391C748 268 661 170 496 170Z"
        />
        <path
          transform="translate(4355 0)"
          d="M364 597C364 777 463 856 595 856C730 856 808 775 808 620V0H1061V660C1061 931 905 1077 684 1077C539 1077 432 1013 360 894V1056H112V0H364Z"
        />
        <path
          transform="translate(5498 0)"
          d="M584 -24C895 -24 1105 199 1105 527C1105 855 895 1080 584 1080C273 1080 63 855 63 527C63 199 273 -24 584 -24ZM584 187C421 187 318 316 318 527C318 739 422 869 584 869C745 869 849 738 849 527C849 317 746 187 584 187Z"
        />
      </g>
    </svg>
  );
}
