#include "link_model.h"

#include <stddef.h>

#include "link_model_params.h"

int64_t link_rshift_round(int64_t v, uint8_t shift)
{
    if (shift == 0u) {
        return v;
    }
    int64_t half = (int64_t)1 << (shift - 1u);
    /* round half away from zero, independent of signed-shift behaviour */
    if (v >= 0) {
        return (v + half) >> shift;
    }
    return -((-v + half) >> shift);
}

int8_t link_clamp_s8(int64_t v, int8_t lo, int8_t hi)
{
    if (v < lo) {
        return lo;
    }
    if (v > hi) {
        return hi;
    }
    return (int8_t)v;
}

int8_t link_quantize_input(int32_t x, const link_input_quant_t *q)
{
    int64_t centred = (int64_t)x - (int64_t)q->offset;
    int64_t scaled = link_rshift_round(centred * (int64_t)q->mult, q->shift);
    return link_clamp_s8(scaled + q->zero_point, -128, 127);
}

bool link_dense_s8(const link_dense_layer_t *layer, const int8_t *in, int8_t *out)
{
    if (layer->in_n == 0u || layer->out_n == 0u ||
        layer->in_n > LINK_MODEL_MAX_WIDTH || layer->out_n > LINK_MODEL_MAX_WIDTH ||
        layer->act_min > layer->act_max) {
        return false;
    }
    for (uint16_t o = 0; o < layer->out_n; ++o) {
        const int8_t *w = &layer->weights[(size_t)o * layer->in_n];
        int64_t acc = layer->bias != NULL ? layer->bias[o] : 0;
        for (uint16_t i = 0; i < layer->in_n; ++i) {
            acc += (int32_t)((int16_t)in[i] - layer->in_zero_point) * (int32_t)w[i];
        }
        if (acc > INT32_MAX || acc < INT32_MIN) {
            return false; /* declared int32 accumulator width exceeded */
        }
        int64_t scaled = link_rshift_round(acc * (int64_t)layer->out_mult, layer->out_shift);
        out[o] = link_clamp_s8(scaled + layer->out_zero_point, layer->act_min, layer->act_max);
    }
    return true;
}

static const link_model_t *s_override = NULL;

void link_model_set_override(const link_model_t *model)
{
    s_override = model; /* NULL restores the compiled default */
}

const link_model_t *link_model_active(void)
{
    if (s_override != NULL) {
        return s_override;
    }
#if LINK_MODEL_AVAILABLE
    return &LINK_MODEL_DESCRIPTOR;
#else
    return NULL;
#endif
}

static void unavailable(link_result_t *r, link_state_t state, const char *version)
{
    r->state = state;
    r->model_version = version;
    r->score_permille = -1;
    r->risk_permille = -1;
    r->confidence_permille = -1;
}

static int32_t head_permille(const link_model_t *m, int8_t q, bool *ok)
{
    int64_t p = link_rshift_round(((int64_t)q - m->head_zero_point) * (int64_t)m->head_mult,
                                  m->head_shift);
    if (p < 0 || p > LINK_PERMILLE_MAX) {
        *ok = false;
        return -1;
    }
    return (int32_t)p;
}

void link_model_infer(const link_request_t *req, link_result_t *result)
{
    const link_model_t *m = link_model_active();
    result->request_id = req->request_id;
    if (m == NULL || !m->approved || m->layer_count == 0u || m->layers == NULL) {
        unavailable(result, LINK_STATE_MODEL_UNAVAILABLE, LINK_MODEL_NONE_VERSION);
        return;
    }
    for (int i = 0; i < LINK_FEATURE_COUNT; ++i) {
        if (req->feature[i] == LINK_SENTINEL_UNAVAILABLE) {
            unavailable(result, LINK_STATE_INSUFFICIENT, m->version);
            return;
        }
    }

    int8_t a[LINK_MODEL_MAX_WIDTH];
    int8_t b[LINK_MODEL_MAX_WIDTH];
    int8_t *in = a;
    int8_t *out = b;
    uint16_t width = LINK_FEATURE_COUNT;
    for (int i = 0; i < LINK_FEATURE_COUNT; ++i) {
        in[i] = link_quantize_input(req->feature[i], &m->input[i]);
    }
    for (uint8_t l = 0; l < m->layer_count; ++l) {
        const link_dense_layer_t *layer = &m->layers[l];
        if (layer->in_n != width || !link_dense_s8(layer, in, out)) {
            unavailable(result, LINK_STATE_MODEL_UNAVAILABLE, m->version);
            return;
        }
        width = layer->out_n;
        int8_t *t = in;
        in = out;
        out = t;
    }
    if (m->score_index >= width || m->risk_index >= width || m->confidence_index >= width) {
        unavailable(result, LINK_STATE_MODEL_UNAVAILABLE, m->version);
        return;
    }
    bool ok = true;
    int32_t score = head_permille(m, in[m->score_index], &ok);
    int32_t risk = head_permille(m, in[m->risk_index], &ok);
    int32_t conf = head_permille(m, in[m->confidence_index], &ok);
    if (!ok) {
        unavailable(result, LINK_STATE_MODEL_UNAVAILABLE, m->version);
        return;
    }
    result->state = LINK_STATE_READY;
    result->model_version = m->version;
    result->score_permille = score;
    result->risk_permille = risk;
    result->confidence_permille = conf;
}
