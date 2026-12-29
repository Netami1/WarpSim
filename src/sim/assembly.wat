;; Assemble stiffness a node at a time. The caller orders the incident
;; corners by element, preserving the sum order for each matrix entry.
(module
  (import "env" "memory" (memory 1))
  (func (export "assemble") (param $rows i32) (param $blocks i32) (param $dirty i32)
    (param $starts i32) (param $corners i32) (param $E i32) (param $brick i32) (param $slots i32) (param $ptr i32) (param $map i32)
    (local $i i32) (local $end i32) (local $corner i32) (local $a i32)
    (local $k i32) (local $s i32) (local $dest i32) (local $b i32) (local $scale v128)
    (loop $row
      (if (i32.load8_u (local.get $dirty)) (then
        ;; Clear just this packed row, or 27 blocks for a standalone matrix.
        (if (local.get $map) (then
          (memory.fill (i32.add (local.get $blocks) (i32.mul (i32.load (local.get $ptr)) (i32.const 72)))
            (i32.const 0) (i32.mul (i32.sub (i32.load offset=4 (local.get $ptr)) (i32.load (local.get $ptr))) (i32.const 72))))
          (else (memory.fill (local.get $blocks) (i32.const 0) (i32.const 1944))))
        (local.set $i (i32.load (local.get $starts)))
        (local.set $end (i32.load offset=4 (local.get $starts)))
        (block $done
          (loop $element
            (br_if $done (i32.ge_u (local.get $i) (local.get $end)))
            (local.set $corner (i32.load (i32.add (local.get $corners) (i32.shl (local.get $i) (i32.const 2)))))
            ;; corner = 8 * element + local node. Clearing the low bits
            ;; gives the byte offset of the element modulus.
            (local.set $scale (v128.load64_splat (i32.add (local.get $E) (i32.and (local.get $corner) (i32.const -8)))))
            (local.set $a (i32.and (local.get $corner) (i32.const 7)))
            (local.set $s (i32.add (local.get $slots) (i32.mul (local.get $a) (i32.const 32))))
            (local.set $k (i32.add (local.get $brick) (i32.mul (local.get $a) (i32.const 576))))
            (local.set $b (i32.const 0))
            (loop $block
              (local.set $dest (i32.load (i32.add (local.get $s) (local.get $b))))
              (if (local.get $map) (then
                (local.set $dest (i32.mul (i32.load (i32.add (local.get $map) (local.get $dest))) (i32.const 72)))))
              (local.set $dest (i32.add (local.get $blocks) (local.get $dest)))
              (v128.store offset=0 (local.get $dest)
                (f64x2.add (v128.load offset=0 (local.get $dest))
                  (f64x2.mul (local.get $scale) (v128.load offset=0 (local.get $k)))))
              (v128.store offset=16 (local.get $dest)
                (f64x2.add (v128.load offset=16 (local.get $dest))
                  (f64x2.mul (local.get $scale) (v128.load offset=16 (local.get $k)))))
              (v128.store offset=32 (local.get $dest)
                (f64x2.add (v128.load offset=32 (local.get $dest))
                  (f64x2.mul (local.get $scale) (v128.load offset=32 (local.get $k)))))
              (v128.store offset=48 (local.get $dest)
                (f64x2.add (v128.load offset=48 (local.get $dest))
                  (f64x2.mul (local.get $scale) (v128.load offset=48 (local.get $k)))))
              (f64.store offset=64 (local.get $dest)
                (f64.add (f64.load offset=64 (local.get $dest))
                  (f64.mul (f64x2.extract_lane 0 (local.get $scale)) (f64.load offset=64 (local.get $k)))))
              (local.set $k (i32.add (local.get $k) (i32.const 72)))
              (local.set $b (i32.add (local.get $b) (i32.const 4)))
              (br_if $block (i32.lt_u (local.get $b) (i32.const 32))))
            (local.set $i (i32.add (local.get $i) (i32.const 1)))
            (br $element)))))
      (if (local.get $map) (then
        (local.set $ptr (i32.add (local.get $ptr) (i32.const 4)))
        (local.set $map (i32.add (local.get $map) (i32.const 108))))
        (else (local.set $blocks (i32.add (local.get $blocks) (i32.const 1944)))))
      (local.set $dirty (i32.add (local.get $dirty) (i32.const 1)))
      (local.set $starts (i32.add (local.get $starts) (i32.const 4)))
      (local.set $rows (i32.sub (local.get $rows) (i32.const 1)))
      (br_if $row (local.get $rows)))))
