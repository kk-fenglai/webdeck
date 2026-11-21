"use client";
import { motion, useReducedMotion } from "motion/react";

export function HomeHero({ title, children }: { title: string; children: React.ReactNode }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: "easeOut" }}
    >
      <h1 className="pt-8 text-center text-2xl font-normal leading-7 lg:pt-14">{title}</h1>
      <div className="mx-auto mt-8 max-w-3xl">{children}</div>
    </motion.div>
  );
}
