"""Compute backends.

The renderer is written against a numpy-compatible array module. The CPU
backend uses numpy; the GPU backend uses CuPy (CUDA) or PyTorch CUDA when
installed. Nothing here pretends to have a GPU: if no CUDA array library is
importable the GPU backend reports itself unavailable with the reason.
"""
from __future__ import annotations


class Backend:
    name = "cpu"
    kind = "cpu"
    device = "cpu"
    xp = None
    reason = ""

    def __repr__(self):
        return "<Backend %s (%s)>" % (self.name, self.device)

    def to_numpy(self, arr):
        return arr

    def sync(self):
        pass

    def info(self):
        return {"name": self.name, "kind": self.kind, "device": self.device}


def _cpu_backend():
    import numpy as _np

    class CpuBackend(Backend):
        name = "cpu"
        kind = "cpu"
        device = "cpu"
        xp = _np

        def info(self):
            return {"name": "cpu", "kind": "cpu", "device": "cpu",
                    "numpy": _np.__version__}
    return CpuBackend()


def _gpu_backend():
    # CuPy first: it is a drop-in numpy replacement so the same kernel code runs.
    try:
        import cupy as cp  # type: ignore
        try:
            n = cp.cuda.runtime.getDeviceCount()
        except Exception as exc:  # driver missing, etc.
            raise RuntimeError("CuPy imported but no CUDA device: %s" % exc)
        if n < 1:
            raise RuntimeError("CuPy imported but no CUDA device found")

        class CupyBackend(Backend):
            name = "gpu"
            kind = "gpu"
            device = "cuda:0"
            xp = cp

            def to_numpy(self, arr):
                return cp.asnumpy(arr)

            def sync(self):
                cp.cuda.Stream.null.synchronize()

            def info(self):
                p = cp.cuda.runtime.getDeviceProperties(0)
                return {"name": "gpu", "kind": "gpu", "device": "cuda:0",
                        "library": "cupy", "device_name": p["name"].decode(),
                        "compute_capability": "%d.%d" % (p["major"], p["minor"])}
        return CupyBackend()
    except Exception as cupy_exc:
        cupy_error = str(cupy_exc)

    try:
        import torch  # type: ignore
        if not torch.cuda.is_available():
            raise RuntimeError("torch present but torch.cuda.is_available() is False")

        class TorchBackend(Backend):
            """Torch backed array shim exposing the small numpy surface we use."""
            name = "gpu"
            kind = "gpu"
            device = "cuda"
            xp = None  # replaced below

            def to_numpy(self, arr):
                return arr.detach().cpu().numpy()

            def sync(self):
                torch.cuda.synchronize()

            def info(self):
                return {"name": "gpu", "kind": "gpu", "device": "cuda",
                        "library": "torch", "device_name": torch.cuda.get_device_name(0)}

        shim = _TorchShim(torch)
        b = TorchBackend()
        b.xp = shim
        return b
    except Exception as torch_exc:
        raise RuntimeError(
            "no GPU backend available (cupy: %s; torch: %s). "
            "Install CuPy for your CUDA version (e.g. pip install cupy-cuda12x) "
            "or run with --backend cpu." % (cupy_error, torch_exc)
        )


class _TorchShim:
    """Minimal numpy-like surface over torch tensors, enough for the renderer."""

    def __init__(self, torch):
        self.t = torch
        self.float32 = torch.float32
        self.uint8 = torch.uint8
        self.pi = 3.141592653589793

    def asarray(self, v, dtype=None):
        dt = self.float32 if dtype is None else dtype
        return self.t.as_tensor(v, dtype=dt, device="cuda")

    def array(self, v, dtype=None):
        return self.asarray(v, dtype)

    def zeros(self, shape, dtype=None):
        return self.t.zeros(shape, dtype=(self.float32 if dtype is None else dtype), device="cuda")

    def full(self, shape, value, dtype=None):
        return self.t.full(shape, value, dtype=(self.float32 if dtype is None else dtype), device="cuda")

    def meshgrid(self, a, b, indexing="xy"):
        return self.t.meshgrid(a, b, indexing=indexing)

    def arange(self, n, dtype=None):
        return self.t.arange(n, dtype=(self.float32 if dtype is None else dtype), device="cuda")

    def stack(self, seq, axis=0):
        return self.t.stack(list(seq), dim=axis)

    def where(self, c, a, b):
        return self.t.where(c, a, b)

    def maximum(self, a, b):
        return self.t.maximum(a, b)

    def minimum(self, a, b):
        return self.t.minimum(a, b)

    def clip(self, a, lo, hi):
        return self.t.clamp(a, lo, hi)

    def abs(self, a):
        return self.t.abs(a)

    def sqrt(self, a):
        return self.t.sqrt(a)

    def sin(self, a):
        return self.t.sin(a)

    def cos(self, a):
        return self.t.cos(a)

    def atan2(self, a, b):
        return self.t.atan2(a, b)

    def exp(self, a):
        return self.t.exp(a)

    def sign(self, a):
        return self.t.sign(a)

    def hypot(self, a, b):
        return self.t.hypot(a, b)


def available_backends():
    out = [{"name": "cpu", "available": True, "detail": "numpy"}]
    try:
        b = _gpu_backend()
        out.append({"name": "gpu", "available": True, "detail": b.info()})
    except Exception as exc:
        out.append({"name": "gpu", "available": False, "detail": str(exc)})
    return out


def get_backend(name="auto"):
    """Return a Backend. name in {auto, cpu, gpu}."""
    name = (name or "auto").lower()
    if name in ("cpu",):
        return _cpu_backend()
    if name in ("gpu", "cuda"):
        return _gpu_backend()
    if name == "auto":
        try:
            return _gpu_backend()
        except Exception:
            return _cpu_backend()
    raise ValueError("unknown backend %r (use auto, cpu or gpu)" % name)
