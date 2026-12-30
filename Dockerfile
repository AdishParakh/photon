# A shared Photon server. Not yet tried on a real server: see README.md.
FROM node:22-bookworm AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      git ca-certificates latexmk biber texlive-latex-extra texlive-science texlive-bibtex-extra \
      texlive-publishers texlive-fonts-recommended texlive-fonts-extra texlive-extra-utils cm-super \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /src/dist/server dist/server
COPY --from=build /src/dist/web dist/web
COPY package.json LICENSE ./
ENV NODE_ENV=production PHOTON_DATA=/data PORT=4870
VOLUME /data
EXPOSE 4870
# Starts as root on purpose: that's what lets it run each project's LaTeX as a separate user with no access to the others.
CMD ["node", "dist/server/main.js"]
