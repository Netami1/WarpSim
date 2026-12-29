;; Full dt only. See advance in thermal.ts for short steps and fallback.
;; Rebuild with scripts/build-thermal.mjs.
(module
  (import "env" "memory" (memory 1))
  (func (export "advance")
    (param $end i32) (param $prev i32) (param $next i32) (param $src i32) (param $g i32)
    (param $C i32) (param $total i32) (param $dep i32) (param $eps i32) (param $tab i32) (param $implicit i32)
    (param $dt f64) (param $cut f64) (param $Ts f64) (param $cte f64) (param $hot f64) (param $spacing f64)
    (local $v i32) (local $i i32) (local $t f64) (local $q f64) (local $c f64) (local $gs f64)
    (local $x f64) (local $rate f64) (local $target f64) (local $e f64)
    ;; v and end are byte offsets into f64 arrays. src holds voxel indices.
    (loop $step
      (block $skip
        (br_if $skip (i32.eqz (i32.load8_u (i32.add (local.get $dep) (i32.shr_u (local.get $v) (i32.const 3))))))
        (local.set $t (f64.load (i32.add (local.get $prev) (local.get $v))))
        ;; Six faces, accumulated left to right.
        (f64.load offset=0 (local.get $g))
        (i32.load offset=0 (local.get $src))
        i32.const 3 i32.shl local.get $prev i32.add f64.load
        local.get $t f64.sub f64.mul
        (f64.load offset=8 (local.get $g))
        (i32.load offset=4 (local.get $src))
        i32.const 3 i32.shl local.get $prev i32.add f64.load
        local.get $t f64.sub f64.mul f64.add
        (f64.load offset=16 (local.get $g))
        (i32.load offset=8 (local.get $src))
        i32.const 3 i32.shl local.get $prev i32.add f64.load
        local.get $t f64.sub f64.mul f64.add
        (f64.load offset=24 (local.get $g))
        (i32.load offset=12 (local.get $src))
        i32.const 3 i32.shl local.get $prev i32.add f64.load
        local.get $t f64.sub f64.mul f64.add
        (f64.load offset=32 (local.get $g))
        (i32.load offset=16 (local.get $src))
        i32.const 3 i32.shl local.get $prev i32.add f64.load
        local.get $t f64.sub f64.mul f64.add
        (f64.load offset=40 (local.get $g))
        (i32.load offset=20 (local.get $src))
        i32.const 3 i32.shl local.get $prev i32.add f64.load
        local.get $t f64.sub f64.mul f64.add
        local.set $q
        (local.set $c (f64.load (i32.add (local.get $C) (local.get $v))))
        (local.set $gs (f64.load (i32.add (local.get $total) (local.get $v))))
        ;; prepare has already tested stability for a full step.
        (if (i32.eqz (i32.load8_u (i32.add (local.get $implicit) (i32.shr_u (local.get $v) (i32.const 3)))))
          (then
            (local.set $t (f64.add (local.get $t) (f64.div (f64.mul (local.get $dt) (local.get $q)) (local.get $c)))))
          (else
            (local.set $t (f64.div
              (f64.add (f64.mul (local.get $c) (local.get $t))
                (f64.mul (local.get $dt) (f64.add (local.get $q) (f64.mul (local.get $gs) (local.get $t)))))
              (f64.add (local.get $c) (f64.mul (local.get $dt) (local.get $gs)))))))
        (f64.store (i32.add (local.get $next) (local.get $v)) (local.get $t)))
      (local.set $src (i32.add (local.get $src) (i32.const 24)))
      (local.set $g (i32.add (local.get $g) (i32.const 48)))
      (local.set $v (i32.add (local.get $v) (i32.const 8)))
      (br_if $step (i32.lt_u (local.get $v) (local.get $end))))

    ;; Strain depends only on the new temperature at this voxel.
    (local.set $v (i32.const 0))
    (loop $relax
      (block $skip
        (local.set $t (f64.load (i32.add (local.get $next) (local.get $v))))
        (br_if $skip (i32.eqz (i32.load8_u (i32.add (local.get $dep) (i32.shr_u (local.get $v) (i32.const 3))))))
        (br_if $skip (f64.lt (local.get $t) (local.get $cut)))
        (if (f64.ge (local.get $t) (local.get $Ts))
          (then (local.set $target (f64.const 0)) (local.set $rate (local.get $hot)))
          (else
            (local.set $target (f64.mul (local.get $cte) (f64.sub (local.get $t) (local.get $Ts))))
            (local.set $x (f64.div (f64.sub (local.get $t) (local.get $cut)) (local.get $spacing)))
            (local.set $i (i32.trunc_sat_f64_s (local.get $x)))
            (local.set $x (f64.sub (local.get $x) (f64.convert_i32_s (local.get $i))))
            (local.set $i (i32.add (local.get $tab) (i32.shl (local.get $i) (i32.const 3))))
            (local.set $rate (f64.load (local.get $i)))
            (local.set $rate (f64.add (local.get $rate)
              (f64.mul (local.get $x) (f64.sub (f64.load offset=8 (local.get $i)) (local.get $rate)))))))
        (local.set $e (f64.load (i32.add (local.get $eps) (local.get $v))))
        (f64.store (i32.add (local.get $eps) (local.get $v))
          (f64.add (local.get $e) (f64.mul (f64.sub (local.get $target) (local.get $e)) (local.get $rate)))))
      (local.set $v (i32.add (local.get $v) (i32.const 8)))
      (br_if $relax (i32.lt_u (local.get $v) (local.get $end))))))
