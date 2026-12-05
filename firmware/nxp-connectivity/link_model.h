/*
 * Integer-only int8 inference interface for Connectivity Reliability.
 *
 * Quantization scheme (per-tensor affine, symmetric int8 weights):
 *   input   q = clamp(zp_in + rshift_round((x - offset) * mult, shift), -128, 127)
 *   dense   acc(int32) = bias + sum((q_in - zp_in) * w),  w zero point = 0
 *   output  q = clamp(zp_out + rshift_round(acc * mult, shift), act_min, act_max)
 * A real scale s is encoded as mult / 2^shift (mult int32 > 0, shift 0..62).
 * All products use int64 intermediates; accumulators are int32 and checked.
 *
 * No model, scaling, label or horizon is defined here. Those come only from an
 * owner-approved manifest (see model/manifest.template.json). Until then
 * link_model_infer() returns LINK_STATE_MODEL_UNAVAILABLE.
 */
#ifndef TRIARCH_LINK_MODEL_H
#define TRIARCH_LINK_MODEL_H

#include <stdbool.h>
#include <stdint.h>

#include "link_protocol.h"

/* Public wire token, also used by the board's missing-input response path. */
#define LINK_MODEL_NONE_VERSION "none"

typedef struct {
    int32_t offset;
    int32_t mult;
    uint8_t shift;
    int8_t zero_point;
} link_input_quant_t;

typedef struct {
    uint16_t in_n;
    uint16_t out_n;
    int8_t in_zero_point;
    const int8_t *weights; /* out_n rows of in_n, row-major */
    const int32_t *bias;   /* out_n */
    int32_t out_mult;
    uint8_t out_shift;
    int8_t out_zero_point;
    int8_t act_min;        /* -128 for none, out_zero_point for ReLU */
    int8_t act_max;
} link_dense_layer_t;

#define LINK_MODEL_MAX_WIDTH 32

typedef struct {
    const char *version;          /* single token */
    bool approved;                /* owner approval recorded in the manifest */
    link_input_quant_t input[LINK_FEATURE_COUNT];
    const link_dense_layer_t *layers;
    uint8_t layer_count;
    /* Output head: index of score/risk/confidence in final layer, and
     * dequantization of the final int8 to permille: p = rshift_round((q - zp) * mult, shift). */
    uint8_t score_index;
    uint8_t risk_index;
    uint8_t confidence_index;
    int8_t head_zero_point;
    int32_t head_mult;
    uint8_t head_shift;
} link_model_t;

int64_t link_rshift_round(int64_t v, uint8_t shift);
int8_t link_clamp_s8(int64_t v, int8_t lo, int8_t hi);
int8_t link_quantize_input(int32_t x, const link_input_quant_t *q);

/* Returns false on a shape problem or int32 accumulator overflow. */
bool link_dense_s8(const link_dense_layer_t *layer, const int8_t *in, int8_t *out);

/*
 * Runs the compiled model if one is present and approved.
 * Sets result->state; numeric fields are -1 unless state is READY.
 * The request must already have passed protocol validation with no sentinel.
 */
void link_model_infer(const link_request_t *req, link_result_t *result);

/* Compiled model descriptor or NULL when none is available (tests may override). */
const link_model_t *link_model_active(void);
void link_model_set_override(const link_model_t *model); /* host tests only; NULL = compiled default */

#endif
