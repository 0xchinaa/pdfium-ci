/*
 * Deliberately buggy canary.
 *
 * This program reads one byte past a heap allocation. It is built with the same
 * clang and the same -fsanitize=address used for the pdfium builds, and the
 * canary workflow requires it to produce an AddressSanitizer report with a
 * symbolized stack naming this file.
 *
 * If this program runs clean, the ASAN lane is blind and every clean result
 * that lane produces is worthless. That is the only thing this file is for.
 */
#include <stdio.h>
#include <stdlib.h>

int main(void) {
  const size_t n = 8;
  unsigned char *buf = (unsigned char *)malloc(n);
  if (!buf) {
    return 2;
  }
  for (size_t i = 0; i < n; i++) {
    buf[i] = (unsigned char)i;
  }

  /* Out-of-bounds read: index n is one past the end of the allocation. */
  volatile unsigned int sum = 0;
  for (size_t i = 0; i <= n; i++) {
    sum += buf[i];
  }

  printf("sum=%u\n", (unsigned)sum);
  free(buf);
  return 0;
}
